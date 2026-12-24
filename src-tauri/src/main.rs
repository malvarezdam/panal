// Evita que se abra una consola junto a la app en la version final.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod browsers;
mod cleanup;
mod commands;
mod error;
mod launcher;
mod mosaico;
mod motor;
mod store;

use error::Falla;
use mosaico::Mosaico;
use motor::Motor;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, Manager, WindowEvent};
use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;
use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR};

/// Los datos van siempre fuera del proyecto, porque contienen cookies de acceso.
fn carpeta_de_datos() -> Result<PathBuf, Falla> {
    // Solo en desarrollo, para probar sin tocar las sesiones reales.
    #[cfg(debug_assertions)]
    if let Some(ruta) = std::env::var_os("MULTISESION_DIR") {
        return Ok(ruta.into());
    }
    std::env::var_os("LOCALAPPDATA")
        .map(|ruta| PathBuf::from(ruta).join("MultiSesionNet"))
        .ok_or_else(|| "carpeta_datos".into())
}

/// La interfaz aun no existe, asi que este es el unico texto traducido aqui.
fn mostrar_error(e: &Falla) {
    const ESPANOL: u16 = 0x0A;
    let mensaje = if unsafe { GetUserDefaultUILanguage() } & 0x3FF == ESPANOL {
        "No se pudo iniciar MultiSesion-Net. Tus datos no se han modificado."
    } else {
        "MultiSesion-Net could not start. Your data has not been changed."
    };
    let utf16 = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<_>>();
    let texto = utf16(&format!("{mensaje}\n\n{} {}", e.codigo, e.detalle));
    let titulo = utf16("MultiSesion-Net");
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
            let motor = motor.unwrap_or_else(|e| {
                mostrar_error(&e);
                std::process::exit(1)
            });
            let ventana = app.get_webview_window("main").ok_or("falta la ventana")?;
            let mosaico = Arc::new(Mosaico::nuevo(ventana.hwnd()?.0 as isize));
            app.manage(Arc::clone(&motor));
            app.manage(Arc::clone(&mosaico));
            let aviso = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(400));
                if motor.refrescar() {
                    let _ = aviso.emit("sesiones-cambiaron", ());
                }
                if let Some(id) = mosaico.ajustar(&motor) {
                    let _ = aviso.emit("sesion-maximizada", id);
                }
            });
            Ok(())
        })
        .on_window_event(|ventana, evento| {
            // Los primeros eventos pueden llegar antes de que la app termine de prepararse.
            let (Some(mosaico), Some(motor)) = (
                ventana.try_state::<Arc<Mosaico>>(),
                ventana.try_state::<Arc<Motor>>(),
            ) else {
                return;
            };
            match evento {
                WindowEvent::Moved(_) => mosaico.seguir(),
                WindowEvent::CloseRequested { .. } => {
                    mosaico.soltar(&motor);
                }
                _ => {}
            }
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
            commands::cerrar_sesion,
            commands::colocar_mosaico,
            commands::activar_mosaico,
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar MultiSesion-Net");
}
