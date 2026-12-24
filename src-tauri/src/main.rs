// Evita que se abra una consola junto a la app en la version final.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod browsers;
mod cleanup;
mod commands;
mod launcher;
mod motor;
mod store;

use motor::Motor;
use std::path::PathBuf;
use tauri::{Emitter, Manager};
use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR};

/// Los datos van siempre fuera del proyecto, porque contienen cookies de acceso.
fn carpeta_de_datos() -> Result<PathBuf, String> {
    // Solo en desarrollo, para probar sin tocar las sesiones reales.
    #[cfg(debug_assertions)]
    if let Some(ruta) = std::env::var_os("MULTISESION_DIR") {
        return Ok(ruta.into());
    }
    std::env::var_os("LOCALAPPDATA")
        .map(|ruta| PathBuf::from(ruta).join("MultiSesionNet"))
        .ok_or_else(|| "Windows no indicó la carpeta de datos del usuario.".into())
}

fn mostrar_error(mensaje: &str) {
    let utf16 = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<_>>();
    let (texto, titulo) = (utf16(mensaje), utf16("MultiSesion-Net"));
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            texto.as_ptr(),
            titulo.as_ptr(),
            MB_ICONERROR,
        )
    };
}

fn main() {
    tauri::Builder::default()
        // Dos copias de la app se sobrescribirian la lista de sesiones.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(ventana) = app.get_webview_window("main") {
                let _ = ventana.unminimize();
                let _ = ventana.set_focus();
            }
        }))
        .setup(|app| {
            let aviso = app.handle().clone();
            let motor = carpeta_de_datos().and_then(|base| {
                Motor::iniciar(&base, move |id| drop(aviso.emit("sesion-cerrada", id)))
            });
            match motor {
                Ok(motor) => app.manage(motor),
                Err(e) => {
                    mostrar_error(&e);
                    std::process::exit(1);
                }
            };
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::listar_navegadores,
            commands::listar_sesiones,
            commands::crear_sesion,
            commands::duplicar_sesion,
            commands::editar_sesion,
            commands::abrir_sesion,
            commands::vaciar_sesion,
            commands::eliminar_sesion,
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar MultiSesion-Net");
}
