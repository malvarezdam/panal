//! Funciones que llama la interfaz. Son `async` para no bloquear la ventana.

use crate::ajustes::{self, Ajustes, Preferencias};
use crate::bandeja::{self, Opcion};
use crate::browsers::{self, Instalado};
use crate::cleanup::Tamano;
use crate::enlaces::{self, Pendiente};
use crate::equipo::{self, Memoria};
use crate::error::Falla;
use crate::mosaico::{Casilla, Mosaico};
use crate::motor::{Apertura, Motor, Vista};
use crate::store::{validar_url, DatosSesion, Plantilla, Sesion};
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, State, WebviewWindow};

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
pub fn crear_varias(
    motor: Estado,
    cantidad: usize,
    datos: DatosSesion,
    colores: Vec<String>,
) -> Result<Vec<Sesion>, Falla> {
    motor.crear_varias(cantidad, datos, &colores)
}

#[tauri::command(async)]
pub fn abrir_en_tanda(motor: Estado, id: &str, pagina: Option<&str>) -> Result<(), Falla> {
    motor.abrir_en_tanda(id, pagina)
}

/// Devuelve la direccion completa, o un error si no es una pagina web.
#[tauri::command(async)]
pub fn comprobar_pagina(texto: &str) -> Result<String, Falla> {
    validar_url(texto)
}

/// Nombre puesto a cada grupo; vacio si conserva el suyo.
#[tauri::command(async)]
pub fn listar_grupos(motor: Estado) -> Vec<String> {
    motor.grupos()
}

#[tauri::command(async)]
pub fn nombrar_grupo(motor: Estado, grupo: u8, nombre: &str) -> Result<(), Falla> {
    motor.nombrar_grupo(grupo, nombre)
}

#[tauri::command(async)]
pub fn listar_plantillas(motor: Estado) -> Vec<Plantilla> {
    motor.plantillas()
}

#[tauri::command(async)]
pub fn guardar_plantilla(motor: Estado, datos: DatosSesion) -> Result<(), Falla> {
    motor.guardar_plantilla(datos)
}

#[tauri::command(async)]
pub fn quitar_plantilla(motor: Estado, nombre: &str) -> Result<(), Falla> {
    motor.quitar_plantilla(nombre)
}

#[tauri::command(async)]
pub fn leer_memoria() -> Memoria {
    equipo::memoria()
}

#[tauri::command(async)]
pub fn abrir_temporal(motor: Estado, datos: DatosSesion) -> Result<Sesion, Falla> {
    motor.abrir_temporal(datos)
}

#[tauri::command(async)]
pub fn conservar_sesion(motor: Estado, id: &str, datos: DatosSesion) -> Result<Sesion, Falla> {
    motor.conservar(id, datos)
}

#[tauri::command(async)]
pub fn leer_ajustes(preferencias: State<Preferencias>) -> Ajustes {
    preferencias.leer()
}

#[tauri::command(async)]
pub fn guardar_ajustes(preferencias: State<Preferencias>, ajustes: Ajustes) -> Result<(), Falla> {
    preferencias.guardar(ajustes)
}

/// Activa los atajos y devuelve los que ya usa otro programa.
#[tauri::command(async)]
pub fn activar_atajos(preferencias: State<Preferencias>) -> Vec<String> {
    preferencias.activar_atajos()
}

#[tauri::command(async)]
pub fn inicia_con_windows() -> bool {
    ajustes::inicia_con_windows()
}

#[tauri::command(async)]
pub fn iniciar_con_windows(activo: bool) -> Result<(), Falla> {
    ajustes::iniciar_con_windows(activo)
}

/// Sesiones que se usaban juntas la ultima vez.
#[tauri::command(async)]
pub fn listar_recientes(motor: Estado) -> Vec<String> {
    motor.recientes()
}

/// Coloca la sesion delante de `antes`, o al final del grupo.
#[tauri::command(async)]
pub fn mover_sesion(motor: Estado, id: &str, grupo: u8, antes: Option<&str>) -> Result<(), Falla> {
    motor.mover(id, grupo, antes)
}

/// Entrega, una sola vez, el enlace pulsado en otro programa.
#[tauri::command(async)]
pub fn tomar_enlace(pendiente: State<Pendiente>) -> Option<String> {
    pendiente.tomar()
}

#[tauri::command(async)]
pub fn estado_enlaces() -> enlaces::Estado {
    enlaces::estado()
}

#[tauri::command(async)]
pub fn registrar_enlaces(activo: bool) -> Result<(), Falla> {
    enlaces::registrar(activo)
}

#[tauri::command(async)]
pub fn elegir_en_windows() -> Result<(), Falla> {
    enlaces::abrir_ajustes_de_windows()
}

/// Pone en el menu de la bandeja las opciones que decide la interfaz.
#[tauri::command(async)]
pub fn actualizar_bandeja(app: AppHandle, opciones: Vec<Opcion>) -> Result<(), Falla> {
    bandeja::actualizar(&app, opciones)
}

#[tauri::command(async)]
pub fn mostrar_panel(app: AppHandle) {
    bandeja::mostrar_panel(&app)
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
pub fn abrir_sesion(
    motor: Estado,
    id: &str,
    nueva_ventana: bool,
    pagina: Option<&str>,
) -> Result<Apertura, Falla> {
    match pagina {
        Some(pagina) => motor.abrir_pagina(id, pagina),
        None => motor.abrir(id, nueva_ventana),
    }
}

#[tauri::command(async)]
pub fn vaciar_sesion(motor: Estado, id: &str) -> Result<(), Falla> {
    motor.vaciar(id)
}

#[tauri::command(async)]
pub fn limpiar_cache(motor: Estado, id: &str) -> Result<(), Falla> {
    motor.limpiar_cache(id)
}

#[tauri::command(async)]
pub fn medir_sesiones(motor: Estado) -> HashMap<String, Tamano> {
    motor.medir()
}

#[tauri::command(async)]
pub fn eliminar_sesion(motor: Estado, id: &str) -> Result<(), Falla> {
    motor.eliminar(id)
}

#[tauri::command(async)]
pub fn cerrar_sesion(motor: Estado, id: &str) {
    motor.cerrar(id)
}

/// Coloca cada sesion abierta sobre su casilla, o dibuja en ella su miniatura.
#[tauri::command(async)]
pub fn colocar_mosaico(
    motor: Estado,
    mosaico: State<Arc<Mosaico>>,
    casillas: Vec<Casilla>,
    ampliada: Option<String>,
    miniaturas: bool,
) {
    mosaico.colocar(&motor, casillas, ampliada, miniaturas)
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
