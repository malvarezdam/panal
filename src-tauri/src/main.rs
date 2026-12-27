// Evita que se abra una consola junto a la app en la version final.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ajustes;
mod atajos;
mod bandeja;
mod browsers;
mod cleanup;
mod commands;
mod componentes;
mod enlaces;
mod equipo;
mod error;
mod launcher;
mod mosaico;
mod motor;
mod recientes;
mod store;

use ajustes::{Preferencias, ATAJO_PANEL, OCULTA};
use enlaces::Pendiente;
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
    let pendiente = Pendiente::default();
    pendiente.recibir(std::env::args());
    tauri::Builder::default()
        .manage(pendiente)
        // Dos copias de la app se sobrescribirian la lista de sesiones.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|a| a == OCULTA) {
                bandeja::mostrar_panel(app);
            }
            let pendiente = app.try_state::<Pendiente>();
            if pendiente.is_some_and(|p| p.recibir(args)) {
                let _ = app.emit("enlace", ());
            }
        }))
        .setup(|app| {
            let aviso = app.handle().clone();
            let inicio = carpeta_de_datos().and_then(|base| {
                let motor = Motor::iniciar(&base, move |id| drop(aviso.emit("sesion-cerrada", id)));
                motor.map(|m| (base, m))
            });
            let (base, motor) = inicio.unwrap_or_else(|e| {
                mostrar_error(&e);
                std::process::exit(1)
            });
            ajustes::corregir_inicio();
            enlaces::corregir();
            let mango = app.handle().clone();
            app.manage(Preferencias::cargar(&base, move |atajo| {
                if atajo == ATAJO_PANEL {
                    bandeja::mostrar_panel(&mango);
                } else {
                    let _ = mango.emit(bandeja::EVENTO, bandeja::TEMPORAL);
                }
            }));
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
            if !std::env::args().any(|a| a == OCULTA) {
                bandeja::mostrar_panel(app.handle());
            }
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
                WindowEvent::CloseRequested { api, .. } => {
                    // Sin icono en la bandeja no habria forma de volver a mostrar el panel.
                    if bandeja::lista(ventana.app_handle()) && ventana.hide().is_ok() {
                        api.prevent_close();
                    }
                    mosaico.soltar(&motor);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::listar_navegadores,
            commands::listar_sesiones,
            commands::crear_sesion,
            commands::crear_varias,
            commands::abrir_en_tanda,
            commands::comprobar_pagina,
            commands::listar_grupos,
            commands::nombrar_grupo,
            commands::listar_plantillas,
            commands::guardar_plantilla,
            commands::quitar_plantilla,
            commands::leer_memoria,
            commands::abrir_temporal,
            commands::conservar_sesion,
            commands::leer_ajustes,
            commands::guardar_ajustes,
            commands::activar_atajos,
            commands::inicia_con_windows,
            commands::iniciar_con_windows,
            commands::listar_recientes,
            commands::mover_sesion,
            commands::tomar_enlace,
            commands::estado_enlaces,
            commands::registrar_enlaces,
            commands::elegir_en_windows,
            commands::actualizar_bandeja,
            commands::mostrar_panel,
            commands::duplicar_sesion,
            commands::editar_sesion,
            commands::abrir_sesion,
            commands::vaciar_sesion,
            commands::limpiar_cache,
            commands::medir_sesiones,
            commands::eliminar_sesion,
            commands::cerrar_sesion,
            commands::colocar_mosaico,
            commands::activar_mosaico,
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar MultiSesion-Net");
}
