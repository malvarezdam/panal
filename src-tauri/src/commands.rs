//! Funciones que llama la interfaz. Son `async` para no bloquear la ventana.

use crate::browsers::{self, Instalado};
use crate::motor::{Apertura, Motor, Vista};
use crate::store::{DatosSesion, Sesion};
use std::sync::Arc;
use tauri::State;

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
pub fn crear_sesion(motor: Estado, datos: DatosSesion) -> Result<Sesion, String> {
    motor.crear(datos)
}

#[tauri::command(async)]
pub fn duplicar_sesion(motor: Estado, id: &str) -> Result<Sesion, String> {
    motor.duplicar(id)
}

#[tauri::command(async)]
pub fn editar_sesion(motor: Estado, id: &str, datos: DatosSesion) -> Result<Sesion, String> {
    motor.editar(id, datos)
}

#[tauri::command(async)]
pub fn abrir_sesion(motor: Estado, id: &str, nueva_ventana: bool) -> Result<Apertura, String> {
    motor.abrir(id, nueva_ventana)
}

#[tauri::command(async)]
pub fn vaciar_sesion(motor: Estado, id: &str) -> Result<(), String> {
    motor.vaciar(id)
}

#[tauri::command(async)]
pub fn eliminar_sesion(motor: Estado, id: &str) -> Result<(), String> {
    motor.eliminar(id)
}
