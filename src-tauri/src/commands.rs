//! Funciones que llama la interfaz. Son `async` para no bloquear la ventana.

use crate::browsers::{self, Instalado};
use crate::error::Falla;
use crate::mosaico::{Casilla, Mosaico};
use crate::motor::{Apertura, Motor, Vista};
use crate::store::{DatosSesion, Sesion};
use std::sync::Arc;
use tauri::{State, WebviewWindow};

type Estado<'a> = State<'a, Arc<Motor>>;

#[tauri::command(async)]
pub fn listar_navegadores() -> Vec<Instalado> {
    browsers::detectar()
}

#[tauri::command(async)]
pub fn listar_sesiones(motor: Estado) -> Vec<Vista> {
    motor.listar()
}

#[tauri::command(async)]
pub fn crear_sesion(motor: Estado, datos: DatosSesion) -> Result<Sesion, Falla> {
    motor.crear(datos)
}

#[tauri::command(async)]
pub fn duplicar_sesion(motor: Estado, id: &str, sufijo: &str) -> Result<Sesion, Falla> {
    motor.duplicar(id, sufijo)
}

#[tauri::command(async)]
pub fn editar_sesion(motor: Estado, id: &str, datos: DatosSesion) -> Result<Sesion, Falla> {
    motor.editar(id, datos)
}

#[tauri::command(async)]
pub fn abrir_sesion(motor: Estado, id: &str, nueva_ventana: bool) -> Result<Apertura, Falla> {
    motor.abrir(id, nueva_ventana)
}

#[tauri::command(async)]
pub fn vaciar_sesion(motor: Estado, id: &str) -> Result<(), Falla> {
    motor.vaciar(id)
}

#[tauri::command(async)]
pub fn eliminar_sesion(motor: Estado, id: &str) -> Result<(), Falla> {
    motor.eliminar(id)
}

#[tauri::command(async)]
pub fn cerrar_sesion(motor: Estado, id: &str) {
    motor.cerrar(id)
}

/// Coloca cada sesion abierta sobre su casilla.
#[tauri::command(async)]
pub fn colocar_mosaico(
    motor: Estado,
    mosaico: State<Arc<Mosaico>>,
    casillas: Vec<Casilla>,
    ampliada: Option<String>,
) {
    mosaico.colocar(&motor, casillas, ampliada)
}

/// Prepara la ventana para el mosaico, o suelta los navegadores al salir de el.
#[tauri::command(async)]
pub fn activar_mosaico(
    motor: Estado,
    mosaico: State<Arc<Mosaico>>,
    ventana: WebviewWindow,
    activo: bool,
) {
    if activo {
        let _ = ventana.maximize();
    } else {
        mosaico.soltar(&motor);
        let _ = ventana.unmaximize();
    }
}
