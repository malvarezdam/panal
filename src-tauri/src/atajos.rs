//! Atajos de teclado que funcionan desde cualquier programa.
//!
//! Windows entrega cada atajo al hilo que lo registro, asi que un unico hilo los gestiona.

use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, VK_F1,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_APP, WM_HOTKEY,
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Combinacion {
    modificadores: u32,
    tecla: u32,
}

impl Combinacion {
    /// Lee, por ejemplo, `Ctrl+Alt+M`. Exige dos modificadores para no quitar a otros
    /// programas atajos corrientes como Ctrl+C.
    pub fn leer(texto: &str) -> Option<Self> {
        let mut partes: Vec<_> = texto.split('+').collect();
        let tecla = partes.pop()?;
        let mut modificadores = 0;
        for parte in partes {
            modificadores |= match parte {
                "Ctrl" => MOD_CONTROL,
                "Alt" => MOD_ALT,
                "Shift" => MOD_SHIFT,
                _ => return None,
            };
        }
        let tecla = match *tecla.as_bytes() {
            [b @ (b'A'..=b'Z' | b'0'..=b'9')] => u32::from(b),
            [b'F', ..] => {
                let n: u32 = tecla[1..].parse().ok()?;
                // F12 esta reservada para los depuradores.
                (1..=11).contains(&n).then(|| u32::from(VK_F1) + n - 1)?
            }
            _ => return None,
        };
        (modificadores.count_ones() >= 2).then_some(Self {
            modificadores,
            tecla,
        })
    }
}

type Encargo = (i32, Option<Combinacion>, Sender<bool>);

pub struct Atajos {
    hilo: u32,
    encargos: Mutex<Sender<Encargo>>,
}

impl Atajos {
    /// `al_pulsar` recibe el numero con el que se registro el atajo.
    pub fn iniciar(al_pulsar: impl Fn(i32) + Send + 'static) -> Self {
        let (encargos, pendientes) = channel::<Encargo>();
        let (listo, hilo) = channel();
        std::thread::spawn(move || unsafe {
            let mut m: MSG = std::mem::zeroed();
            // Crea la cola de mensajes del hilo antes de que nadie le escriba.
            PeekMessageW(&mut m, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
            let _ = listo.send(GetCurrentThreadId());
            while GetMessageW(&mut m, std::ptr::null_mut(), 0, 0) > 0 {
                if m.message == WM_HOTKEY {
                    al_pulsar(m.wParam as i32);
                }
                for (id, combinacion, respuesta) in pendientes.try_iter() {
                    UnregisterHotKey(std::ptr::null_mut(), id);
                    let bien = combinacion.is_none_or(|c| {
                        let modificadores = c.modificadores | MOD_NOREPEAT;
                        RegisterHotKey(std::ptr::null_mut(), id, modificadores, c.tecla) != 0
                    });
                    let _ = respuesta.send(bien);
                }
            }
        });
        Self {
            hilo: hilo.recv().unwrap_or(0),
            encargos: Mutex::new(encargos),
        }
    }

    /// Cambia o quita un atajo. `false` si otro programa ya usa esa combinacion.
    pub fn fijar(&self, id: i32, combinacion: Option<Combinacion>) -> bool {
        let (tx, rx) = channel();
        let encargos = self.encargos.lock().unwrap_or_else(|e| e.into_inner());
        encargos.send((id, combinacion, tx)).is_ok()
            && unsafe { PostThreadMessageW(self.hilo, WM_APP, 0, 0) } != 0
            && rx.recv().unwrap_or(false)
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn lee_combinaciones() {
        assert_eq!(
            Combinacion::leer("Ctrl+Alt+M"),
            Some(Combinacion {
                modificadores: MOD_CONTROL | MOD_ALT,
                tecla: 0x4D
            })
        );
        assert_eq!(
            Combinacion::leer("Ctrl+Shift+F11").unwrap().tecla,
            0x7A,
            "F11"
        );
        for mala in [
            "",
            "M",
            "Ctrl+M",
            "Ctrl+Ctrl+M",
            "Ctrl+Alt",
            "Ctrl+Alt+",
            "Ctrl+Alt+ñ",
            "Ctrl+Alt+Fé",
            "Ctrl+Alt+F12",
            "Ctrl+Alt+F0",
            "Win+Alt+M",
            "ctrl+alt+m",
        ] {
            assert_eq!(Combinacion::leer(mala), None, "{mala}");
        }
    }

    #[test]
    fn avisa_si_la_combinacion_esta_ocupada() {
        let (uno, otro) = (Atajos::iniciar(|_| {}), Atajos::iniciar(|_| {}));
        let c = Combinacion::leer("Ctrl+Alt+Shift+F8");
        assert!(uno.fijar(1, c));
        assert!(!otro.fijar(1, c), "ocupada");
        assert!(uno.fijar(1, None));
        assert!(otro.fijar(1, c), "libre de nuevo");
        assert!(otro.fijar(1, None));
    }
}
