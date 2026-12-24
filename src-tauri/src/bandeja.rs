//! Icono de la bandeja del sistema.
//!
//! La interfaz decide las opciones, para que los textos y el orden esten en un solo sitio.
//! Al elegir una se le devuelve su id, salvo las dos que deben funcionar siempre: el panel y salir.

use crate::error::{falla, Falla};
use crate::mosaico::Mosaico;
use crate::motor::Motor;
use serde::Deserialize;
use std::sync::Arc;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

/// Evento que recibe la interfaz con el id elegido.
pub const EVENTO: &str = "bandeja";
pub const TEMPORAL: &str = "temporal";
const PANEL: &str = "panel";
const SALIR: &str = "salir";
const ICONO: &str = "principal";

/// Sin texto, es una linea de separacion.
#[derive(Deserialize)]
pub struct Opcion {
    id: String,
    texto: String,
}

pub fn lista(app: &AppHandle) -> bool {
    app.tray_by_id(ICONO).is_some()
}

pub fn actualizar(app: &AppHandle, opciones: Vec<Opcion>) -> Result<(), Falla> {
    cambiar(app, opciones).map_err(|e| falla("bandeja", e))
}

fn cambiar(app: &AppHandle, opciones: Vec<Opcion>) -> tauri::Result<()> {
    let menu = Menu::new(app)?;
    for o in opciones {
        let elemento: Box<dyn IsMenuItem<_>> = if o.texto.is_empty() {
            Box::new(PredefinedMenuItem::separator(app)?)
        } else {
            // Un «&» suelto subrayaria la letra siguiente.
            let texto = o.texto.replace('&', "&&");
            Box::new(MenuItem::with_id(app, o.id, texto, true, None::<&str>)?)
        };
        menu.append(&*elemento)?;
    }
    if let Some(icono) = app.tray_by_id(ICONO) {
        return icono.set_menu(Some(menu));
    }
    let mut icono = TrayIconBuilder::with_id(ICONO)
        .tooltip("MultiSesion-Net")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            PANEL => mostrar_panel(app),
            SALIR => salir(app),
            id => drop(app.emit(EVENTO, id)),
        })
        .on_tray_icon_event(|icono, e| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = e
            {
                mostrar_panel(icono.app_handle());
            }
        });
    if let Some(imagen) = app.default_window_icon() {
        icono = icono.icon(imagen.clone());
    }
    icono.build(app).map(drop)
}

pub fn mostrar_panel(app: &AppHandle) {
    if let Some(ventana) = app.get_webview_window("main") {
        let _ = ventana.show();
        let _ = ventana.unminimize();
        let _ = ventana.set_focus();
        // Si estaba en mosaico, la interfaz vuelve a colocar las sesiones.
        let _ = app.emit("panel-visible", ());
    }
}

/// Cierra la app. Los navegadores siguen abiertos.
fn salir(app: &AppHandle) {
    if let (Some(mosaico), Some(motor)) = (
        app.try_state::<Arc<Mosaico>>(),
        app.try_state::<Arc<Motor>>(),
    ) {
        mosaico.soltar(&motor);
    }
    app.exit(0);
}
