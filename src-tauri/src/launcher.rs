//! Abrir el navegador, encontrar sus procesos y enfocar su ventana.

use crate::browsers::Navegador;
use std::ffi::OsString;
use std::path::Path;
use std::process::{Command, Stdio};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM};
use windows_sys::Win32::System::Threading::{
    OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId,
    IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, GW_OWNER, SW_RESTORE,
};

const OPCION_DATOS: &str = "--user-data-dir=";

/// Todas las opciones de arranque del navegador estan reunidas aqui.
fn argumentos(
    navegador: Navegador,
    datos: &Path,
    url: Option<&str>,
    nueva_ventana: bool,
) -> Vec<OsString> {
    let mut carpeta = OsString::from(OPCION_DATOS);
    carpeta.push(datos);
    let mut args = vec![
        carpeta,
        "--no-first-run".into(),
        "--no-default-browser-check".into(),
        "--disable-background-mode".into(),
    ];
    if navegador == Navegador::Edge {
        // Sin esto, Edge inicia sesion solo con la cuenta de Windows y sincroniza la sesion nueva.
        args.push("--disable-features=msImplicitSignin".into());
    }
    if nueva_ventana {
        args.push("--new-window".into());
    }
    args.extend(url.map(OsString::from));
    args
}

/// Arranca el navegador directamente, sin consola. Devuelve el PID.
pub fn abrir(
    navegador: Navegador,
    datos: &Path,
    url: Option<&str>,
    nueva_ventana: bool,
) -> Result<u32, String> {
    let exe = navegador
        .ruta()
        .ok_or_else(|| format!("No se encontró {}. ¿Está instalado?", navegador.nombre()))?;
    Command::new(exe)
        .args(argumentos(navegador, datos, url, nueva_ventana))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|hijo| hijo.id())
        .map_err(|e| format!("No se pudo abrir {}: {e}", navegador.nombre()))
}

/// Procesos principales de los navegadores, con su carpeta de datos.
pub struct Procesos(Vec<(u32, String)>);

impl Procesos {
    pub fn leer() -> Result<Self, String> {
        let mut sistema = System::new()
            .map_err(|e| format!("No se pudieron consultar los procesos abiertos: {e}"))?;
        sistema.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing(),
        );
        let pids: Vec<_> = sistema
            .processes()
            .iter()
            .filter(|(_, p)| {
                Navegador::TODOS
                    .iter()
                    .any(|n| p.name().eq_ignore_ascii_case(n.ejecutable()))
            })
            .map(|(pid, _)| *pid)
            .collect();
        // La linea de comandos es cara de leer: solo se pide para los navegadores.
        sistema.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always),
        );
        Ok(Self(
            pids.iter()
                .filter_map(|pid| {
                    let cmd = sistema.process(*pid)?.cmd();
                    Some((pid.as_u32(), carpeta_de(cmd)?))
                })
                .collect(),
        ))
    }

    pub fn de(&self, datos: &Path) -> Option<u32> {
        let buscada = normalizar(&datos.to_string_lossy());
        self.0
            .iter()
            .find(|(_, carpeta)| *carpeta == buscada)
            .map(|(pid, _)| *pid)
    }
}

/// Carpeta de datos de un proceso principal; `None` para los procesos hijos (`--type=`).
fn carpeta_de(cmd: &[OsString]) -> Option<String> {
    let mut carpeta = None;
    for arg in cmd.iter().map(|a| a.to_string_lossy()) {
        if arg.starts_with("--type=") {
            return None;
        }
        if let Some(valor) = arg.strip_prefix(OPCION_DATOS) {
            carpeta = Some(normalizar(valor));
        }
    }
    carpeta
}

fn normalizar(ruta: &str) -> String {
    ruta.trim_matches('"')
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

/// Espera a que termine un proceso. Mantener el identificador abierto evita que
/// Windows reutilice el PID mientras tanto.
pub struct Vigilado(isize);

impl Vigilado {
    pub fn nuevo(pid: u32) -> Option<Self> {
        let h = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        (!h.is_null()).then_some(Self(h as isize))
    }

    pub fn esperar(&self) {
        unsafe { WaitForSingleObject(self.0 as _, INFINITE) };
    }
}

impl Drop for Vigilado {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0 as _) };
    }
}

struct Busqueda {
    pid: u32,
    ventanas: Vec<HWND>,
}

unsafe extern "system" fn anotar(h: HWND, dato: LPARAM) -> i32 {
    let b = &mut *(dato as *mut Busqueda);
    let mut pid = 0;
    GetWindowThreadProcessId(h, &mut pid);
    if pid == b.pid
        && IsWindowVisible(h) != 0
        && GetWindow(h, GW_OWNER).is_null()
        && GetWindowTextLengthW(h) > 0
    {
        let mut clase = [0u16; 64];
        let n = GetClassNameW(h, clase.as_mut_ptr(), clase.len() as i32).max(0) as usize;
        if String::from_utf16_lossy(&clase[..n]).starts_with("Chrome_WidgetWin_") {
            b.ventanas.push(h);
        }
    }
    1
}

/// Ventanas del navegador, de la mas reciente a la mas antigua.
pub fn ventanas(pid: u32) -> Vec<HWND> {
    let mut b = Busqueda {
        pid,
        ventanas: Vec::new(),
    };
    unsafe { EnumWindows(Some(anotar), &mut b as *mut Busqueda as LPARAM) };
    b.ventanas
}

/// Trae al frente la ventana mas reciente. `false` si el proceso aun no tiene ninguna.
pub fn enfocar(pid: u32) -> bool {
    let Some(&h) = ventanas(pid).first() else {
        return false;
    };
    unsafe {
        if IsIconic(h) != 0 {
            ShowWindow(h, SW_RESTORE);
        }
        // Si Windows no permite robar el foco, el icono parpadea en la barra de tareas.
        SetForegroundWindow(h);
    }
    true
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn textos(n: Navegador, url: Option<&str>, nueva: bool) -> Vec<String> {
        argumentos(n, Path::new(r"C:\Mis datos\a"), url, nueva)
            .into_iter()
            .map(|a| a.into_string().unwrap())
            .collect()
    }

    #[test]
    fn arma_los_argumentos() {
        let chrome = textos(Navegador::Chrome, Some("https://example.com/"), false);
        assert_eq!(chrome[0], r"--user-data-dir=C:\Mis datos\a");
        assert_eq!(chrome.last().unwrap(), "https://example.com/");
        assert!(!chrome
            .iter()
            .any(|a| a.contains("msImplicitSignin") || a == "--new-window"));
        let edge = textos(Navegador::Edge, None, true);
        assert!(edge.contains(&"--disable-features=msImplicitSignin".to_string()));
        assert!(edge.contains(&"--new-window".to_string()));
    }

    #[test]
    fn reconoce_la_carpeta_solo_en_el_proceso_principal() {
        let cmd = |v: &[&str]| v.iter().map(OsString::from).collect::<Vec<_>>();
        let c = r"--user-data-dir=C:\Datos\ABC\";
        assert_eq!(
            carpeta_de(&cmd(&["chrome.exe", c])).unwrap(),
            r"c:\datos\abc"
        );
        assert!(carpeta_de(&cmd(&["chrome.exe", "--type=renderer", c])).is_none());
        assert!(carpeta_de(&cmd(&["chrome.exe"])).is_none());
    }
}
