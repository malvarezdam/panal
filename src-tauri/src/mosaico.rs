//! Coloca las ventanas reales de los navegadores sobre las casillas de la app.
//!
//! La app pasa a ser «duena» de cada ventana: Windows las mantiene por encima de ella y
//! las oculta al minimizarla, pero siguen siendo ventanas normales del navegador. Si la
//! app se cierra de golpe, los navegadores continuan abiertos.
//!
//! Con muchas sesiones no cabrian ni sus barras. Entonces cada ventana conserva un tamano
//! util fuera de la pantalla y Windows dibuja en la casilla una copia reducida y en vivo.

use crate::launcher::{self, Foto};
use crate::motor::Motor;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, TryLockError};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
use windows_sys::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DwmRegisterThumbnail, DwmUnregisterThumbnail,
    DwmUpdateThumbnailProperties, DWMWA_EXTENDED_FRAME_BOUNDS, DWM_THUMBNAIL_PROPERTIES,
    DWM_TNP_RECTDESTINATION, DWM_TNP_VISIBLE,
};
use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, GetWindowRect, IsIconic, IsWindowVisible, IsZoomed, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, ShowWindowAsync, GWLP_HWNDPARENT, GWL_STYLE, HWND_TOP,
    SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOSENDCHANGING, SWP_NOZORDER, SW_HIDE, SW_RESTORE,
    SW_SHOWNA, SW_SHOWNOACTIVATE, WS_CAPTION,
};

/// Lugar de las ventanas que no se ven directamente. Windows no admite mucho mas de 32000.
const FUERA: i32 = -20000;
/// Ancho minimo de una ventana mostrada en miniatura, en pixeles fisicos.
const ANCHO_MINIATURA: i32 = 960;

/// Zona de la app reservada a una sesion, en pixeles fisicos. Con ancho 0 no se muestra.
#[derive(Clone, Debug, Deserialize)]
pub struct Casilla {
    pub id: String,
    pub x: i32,
    pub y: i32,
    pub ancho: i32,
    pub alto: i32,
}

struct Tomada {
    ventana: isize,
    /// Donde estaba antes, para devolverla a su sitio.
    original: RECT,
    miniatura: Option<Miniatura>,
}

/// Copia en vivo de una ventana, dibujada por Windows sobre la app.
struct Miniatura {
    copia: isize,
    zona: [i32; 4],
}

impl Miniatura {
    fn nueva(app: HWND, ventana: HWND) -> Option<Self> {
        let mut copia = 0;
        let bien = unsafe { DwmRegisterThumbnail(app, ventana, &mut copia) } == 0;
        bien.then_some(Self {
            copia,
            zona: [0; 4],
        })
    }

    fn poner(&mut self, c: &Casilla) {
        let zona = [c.x, c.y, c.x + c.ancho, c.y + c.alto];
        if zona == self.zona {
            return;
        }
        let [left, top, right, bottom] = zona;
        let propiedades = DWM_THUMBNAIL_PROPERTIES {
            dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_VISIBLE,
            rcDestination: RECT {
                left,
                top,
                right,
                bottom,
            },
            fVisible: 1,
            ..Default::default()
        };
        if unsafe { DwmUpdateThumbnailProperties(self.copia, &propiedades) } == 0 {
            self.zona = zona;
        }
    }
}

impl Drop for Miniatura {
    fn drop(&mut self) {
        unsafe { DwmUnregisterThumbnail(self.copia) };
    }
}

#[derive(Default)]
struct Datos {
    activo: bool,
    casillas: Vec<Casilla>,
    ampliada: Option<String>,
    miniaturas: bool,
    tomadas: HashMap<String, Tomada>,
}

pub struct Mosaico {
    app: isize,
    datos: Mutex<Datos>,
}

impl Mosaico {
    pub fn nuevo(app: isize) -> Self {
        launcher::fijar_duena(app);
        Self {
            app,
            datos: Mutex::default(),
        }
    }

    fn tomar(&self) -> MutexGuard<'_, Datos> {
        self.datos.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn colocar(
        &self,
        motor: &Motor,
        casillas: Vec<Casilla>,
        ampliada: Option<String>,
        miniaturas: bool,
    ) {
        {
            let mut d = self.tomar();
            d.activo = true;
            launcher::fijar_mosaico(true);
            d.casillas = casillas;
            d.ampliada = ampliada;
            d.miniaturas = miniaturas;
        }
        self.ajustar(motor);
    }

    /// Toma las ventanas nuevas y recoloca las que no esten en su sitio.
    /// Devuelve la sesion que el usuario quiso maximizar, si la hay.
    pub fn ajustar(&self, motor: &Motor) -> Option<String> {
        let mut d = self.tomar();
        let app = self.app as HWND;
        if !d.activo || unsafe { IsIconic(app) != 0 || IsWindowVisible(app) == 0 } {
            return None;
        }
        let abiertas = motor.abiertas();
        let foto = Foto::tomar();
        d.tomadas.retain(|id, t| {
            abiertas
                .iter()
                .any(|(a, pid)| a == id && launcher::es_de(t.ventana as HWND, *pid))
        });
        for (id, pid) in &abiertas {
            if d.tomadas.contains_key(id) || !d.casillas.iter().any(|c| c.id == *id) {
                continue;
            }
            if let Some(h) = foto.ventana(*pid) {
                // Si se cierra estando encogida, la proxima apertura no debe heredar ese tamano.
                motor.marcar_encogida(id, true);
                d.tomadas.insert(id.clone(), tomar_ventana(h, self.app));
            }
        }
        let mut maximizada = None;
        for (id, t) in &d.tomadas {
            let h = t.ventana as HWND;
            unsafe {
                if IsZoomed(h) != 0 {
                    ShowWindowAsync(h, SW_RESTORE);
                    maximizada = Some(id.clone());
                } else if IsIconic(h) != 0 {
                    ShowWindowAsync(h, SW_SHOWNOACTIVATE);
                }
            }
        }
        self.mover(&mut d);
        maximizada
    }

    /// Sigue a la app mientras se arrastra. Se llama desde el hilo de la ventana, que
    /// nunca debe esperar: si hay otro ajuste en curso, este ya la colocara.
    pub fn seguir(&self) {
        match self.datos.try_lock() {
            Ok(mut d) if d.activo => self.mover(&mut d),
            _ => {}
        }
    }

    fn mover(&self, d: &mut Datos) {
        let app = self.app as HWND;
        let mut origen = POINT { x: 0, y: 0 };
        unsafe { ClientToScreen(app, &mut origen) };
        for c in &d.casillas {
            let Some(t) = d.tomadas.get_mut(&c.id) else {
                continue;
            };
            let h = t.ventana as HWND;
            let ampliada = d.ampliada.as_deref() == Some(&c.id);
            let fuera = c.ancho == 0 || d.miniaturas && !ampliada;
            // La casilla ampliada ocupa el sitio de todas las miniaturas.
            if !fuera || c.ancho == 0 || d.ampliada.is_some() {
                t.miniatura = None;
            } else {
                if t.miniatura.is_none() {
                    t.miniatura = Miniatura::nueva(app, h);
                }
                if let Some(m) = &mut t.miniatura {
                    m.poner(c);
                }
            }
            if unsafe { IsZoomed(h) != 0 || IsIconic(h) != 0 } || a_pantalla_completa(h) {
                continue;
            }
            let (actual, margen) = medidas(h);
            let (x, y, ancho, alto) = if !fuera {
                (origen.x + c.x, origen.y + c.y, c.ancho, c.alto)
            } else if c.ancho > 0 {
                // Misma forma que la casilla, para que la miniatura la llene.
                let ancho = c.ancho.max(ANCHO_MINIATURA);
                (FUERA, FUERA, ancho, c.alto * ancho / c.ancho)
            } else {
                let ancho = actual.right - actual.left - margen.left - margen.right;
                let alto = actual.bottom - actual.top - margen.top - margen.bottom;
                (FUERA, FUERA, ancho, alto)
            };
            let (x, y) = (x - margen.left, y - margen.top);
            let ancho = ancho + margen.left + margen.right;
            let alto = alto + margen.top + margen.bottom;
            let en_su_sitio = actual.left == x
                && actual.top == y
                && actual.right - actual.left == ancho
                && actual.bottom - actual.top == alto;
            // No se pelea con el usuario mientras arrastra esa ventana.
            if en_su_sitio && !ampliada || !fuera && arrastrando(h) {
                continue;
            }
            // Sin NOSENDCHANGING, el navegador impondria su ancho minimo (unos 500 px).
            let mut opciones = SWP_NOACTIVATE | SWP_NOSENDCHANGING | SWP_ASYNCWINDOWPOS;
            if !ampliada {
                opciones |= SWP_NOZORDER;
            }
            unsafe { SetWindowPos(h, HWND_TOP, x, y, ancho, alto, opciones) };
        }
    }

    /// Devuelve todas las ventanas a su sitio como ventanas independientes.
    pub fn soltar(&self, motor: &Motor) {
        let inicio = Instant::now();
        let mut d = loop {
            match self.datos.try_lock() {
                Ok(d) => break d,
                Err(TryLockError::Poisoned(e)) => break e.into_inner(),
                Err(TryLockError::WouldBlock) if inicio.elapsed() > Duration::from_secs(1) => {
                    return;
                }
                Err(TryLockError::WouldBlock) => sleep(Duration::from_millis(10)),
            }
        };
        d.activo = false;
        launcher::fijar_mosaico(false);
        d.casillas.clear();
        for (id, t) in std::mem::take(&mut d.tomadas) {
            let (h, o) = (t.ventana as HWND, t.original);
            unsafe {
                // Ocultar y mostrar hace que vuelva a aparecer en la barra de tareas.
                ShowWindow(h, SW_HIDE);
                SetWindowLongPtrW(h, GWLP_HWNDPARENT, 0);
                let (ancho, alto) = (o.right - o.left, o.bottom - o.top);
                SetWindowPos(h, HWND_TOP, o.left, o.top, ancho, alto, SWP_NOACTIVATE);
                ShowWindow(h, SW_SHOWNA);
            }
            motor.marcar_encogida(&id, false);
        }
    }
}

fn tomar_ventana(h: HWND, app: isize) -> Tomada {
    unsafe {
        if IsZoomed(h) != 0 || IsIconic(h) != 0 {
            ShowWindow(h, SW_RESTORE);
        }
        let original = medidas(h).0;
        SetWindowLongPtrW(h, GWLP_HWNDPARENT, app);
        Tomada {
            ventana: h as isize,
            original,
            miniatura: None,
        }
    }
}

/// Posicion de la ventana y grosor de su borde invisible.
fn medidas(h: HWND) -> (RECT, RECT) {
    let vacio = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let (mut total, mut visible) = (vacio, vacio);
    unsafe {
        GetWindowRect(h, &mut total);
        let tamano = size_of::<RECT>() as u32;
        let destino = (&mut visible as *mut RECT).cast();
        if DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS as u32, destino, tamano) != 0 {
            return (total, vacio);
        }
    }
    let margen = RECT {
        left: (visible.left - total.left).clamp(0, 20),
        top: (visible.top - total.top).clamp(0, 20),
        right: (total.right - visible.right).clamp(0, 20),
        bottom: (total.bottom - visible.bottom).clamp(0, 20),
    };
    (total, margen)
}

fn a_pantalla_completa(h: HWND) -> bool {
    unsafe { GetWindowLongPtrW(h, GWL_STYLE) as u32 & WS_CAPTION != WS_CAPTION }
}

fn arrastrando(h: HWND) -> bool {
    unsafe { GetAsyncKeyState(VK_LBUTTON as i32) < 0 && launcher::en_primer_plano(h) }
}
