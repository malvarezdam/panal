//! Une el almacen, el lanzador y el borrado, y sabe que sesiones estan abiertas.

use crate::browsers::Navegador;
use crate::cleanup::{self, Tamano};
use crate::componentes;
use crate::equipo;
use crate::error::{falla, Falla};
use crate::launcher::{self, Foto, Procesos, Vigilado};
use crate::recientes::Recientes;
use crate::store::{validar_url, Almacen, DatosSesion, Plantilla, Sesion};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

/// Tiempo durante el que una sesion recien abierta puede no tener ventana todavia.
const ARRANQUE: Duration = Duration::from_secs(15);
const INTENTOS_RECOGER: u32 = 60;
/// Con el equipo muy cargado, Windows puede retener los archivos varios segundos tras cerrar.
const ESPERA_BORRADO: Duration = Duration::from_secs(15);
/// Lo que una tanda espera a que la primera sesion de Brave descargue sus listas.
const ESPERA_COMPONENTES: Duration = Duration::from_secs(45);
const ENTRE_ALIVIOS: Duration = Duration::from_secs(8);
const ESPERA_CIERRE: Duration = Duration::from_secs(20);

/// Marca de que la ventana se cerro encogida en el mosaico.
const ENCOGIDA: &str = "multisesion-encogida";

struct Abierta {
    pid: u32,
    desde: Instant,
    /// Ya mostro alguna ventana. El proceso puede tardar en terminar tras cerrarla.
    vista: bool,
}

impl Abierta {
    fn activa(&self, foto: &Foto) -> bool {
        foto.tiene(self.pid) || self.arrancando()
    }

    fn arrancando(&self) -> bool {
        !self.vista && self.desde.elapsed() < ARRANQUE
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Apertura {
    Abierta,
    Enfocada,
    /// Ya se estaba abriendo: no se lanza otra vez.
    Abriendo,
}

#[derive(Serialize)]
pub struct Vista {
    #[serde(flatten)]
    pub sesion: Sesion,
    pub abierta: bool,
    /// Tiene carpeta de datos, asi que no puede cambiar de navegador.
    pub con_datos: bool,
}

pub struct Motor {
    base: PathBuf,
    almacen: Mutex<Almacen>,
    abiertas: Mutex<HashMap<String, Abierta>>,
    /// Sesiones que la interfaz conoce como abiertas.
    ultimas: Mutex<Vec<String>>,
    recientes: Mutex<Recientes>,
    /// Impide, por ejemplo, abrir una sesion mientras se borra.
    operacion: Mutex<()>,
    /// Ultima vez que se comprimio la memoria de las sesiones.
    aliviado: Mutex<Option<Instant>>,
    al_cerrar: Box<dyn Fn(&str) + Send + Sync>,
}

fn tomar<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

const GUARDADAS: &str = "sessions";
const TEMPORALES: &str = "temp";

impl Motor {
    /// `al_cerrar` recibe el id de cada sesion cuyo navegador termina.
    pub fn iniciar(
        base: &Path,
        al_cerrar: impl Fn(&str) + Send + Sync + 'static,
    ) -> Result<Arc<Self>, Falla> {
        let motor = Arc::new(Self {
            base: base.to_path_buf(),
            almacen: Mutex::new(Almacen::cargar(base)?),
            abiertas: Mutex::default(),
            ultimas: Mutex::default(),
            recientes: Mutex::new(Recientes::cargar(base)),
            operacion: Mutex::default(),
            aliviado: Mutex::default(),
            al_cerrar: Box::new(al_cerrar),
        });
        // Reconoce las sesiones que quedaron abiertas de una ejecucion anterior y recoge
        // las temporales que se cerraron mientras la app no estaba.
        let procesos = Procesos::leer()?;
        let sesiones = tomar(&motor.almacen).sesiones().to_vec();
        for sesion in &sesiones {
            if let Some(pid) = procesos.de(&motor.carpeta(sesion)) {
                launcher::rescatar(pid);
                motor.registrar(sesion, pid);
            } else {
                motor.recoger(sesion, Duration::ZERO);
            }
        }
        for id in cleanup::carpetas(base, TEMPORALES) {
            let suelta = !sesiones.iter().any(|s| s.id == id);
            if suelta && procesos.de(&base.join(TEMPORALES).join(&id)).is_none() {
                let _ = cleanup::apartar(base, TEMPORALES, &id, Duration::ZERO);
            }
        }
        let base = motor.base.clone();
        thread::spawn(move || cleanup::vaciar_papelera(&base));
        Ok(motor)
    }

    fn carpeta(&self, sesion: &Sesion) -> PathBuf {
        self.base.join(self.grupo(sesion)).join(&sesion.id)
    }

    /// Una temporal que se decidio guardar sigue en su sitio hasta que se cierra.
    fn grupo(&self, sesion: &Sesion) -> &'static str {
        let en = |grupo| self.base.join(grupo).join(&sesion.id).exists();
        if sesion.temporal || (en(TEMPORALES) && !en(GUARDADAS)) {
            TEMPORALES
        } else {
            GUARDADAS
        }
    }

    /// Con la sesion ya cerrada: borra una temporal, o lleva a su sitio una que se guardo.
    /// Si hay archivos en uso no cambia nada y devuelve `false`.
    fn recoger(&self, sesion: &Sesion, limite: Duration) -> bool {
        let hecho = if sesion.temporal {
            cleanup::apartar(&self.base, TEMPORALES, &sesion.id, limite)
                .and_then(|_| tomar(&self.almacen).quitar(&sesion.id))
        } else if self.grupo(sesion) == TEMPORALES {
            cleanup::trasladar(&self.base, TEMPORALES, GUARDADAS, &sesion.id, limite)
        } else {
            Ok(())
        };
        hecho.is_ok()
    }

    fn sesion(&self, id: &str) -> Result<Sesion, Falla> {
        tomar(&self.almacen).buscar(id).cloned()
    }

    pub fn listar(&self) -> Vec<Vista> {
        let foto = Foto::tomar();
        let abiertas = tomar(&self.abiertas);
        tomar(&self.almacen)
            .sesiones()
            .iter()
            .map(|s| Vista {
                sesion: s.clone(),
                abierta: abiertas.get(&s.id).is_some_and(|a| a.activa(&foto)),
                con_datos: self.carpeta(s).exists(),
            })
            .collect()
    }

    pub fn crear(&self, datos: DatosSesion) -> Result<Sesion, Falla> {
        tomar(&self.almacen).crear(datos, false)
    }

    pub fn crear_varias(
        &self,
        cantidad: usize,
        datos: DatosSesion,
        colores: &[String],
    ) -> Result<Vec<Sesion>, Falla> {
        tomar(&self.almacen).crear_varias(cantidad, datos, colores)
    }

    pub fn plantillas(&self) -> Vec<Plantilla> {
        tomar(&self.almacen).plantillas().to_vec()
    }

    pub fn guardar_plantilla(&self, datos: DatosSesion) -> Result<(), Falla> {
        tomar(&self.almacen).guardar_plantilla(datos)
    }

    pub fn quitar_plantilla(&self, nombre: &str) -> Result<(), Falla> {
        tomar(&self.almacen).quitar_plantilla(nombre)
    }

    pub fn grupos(&self) -> Vec<String> {
        tomar(&self.almacen).grupos().to_vec()
    }

    pub fn nombrar_grupo(&self, grupo: u8, nombre: &str) -> Result<(), Falla> {
        tomar(&self.almacen).nombrar_grupo(grupo, nombre)
    }

    /// Abre una sesion como parte de una tanda: espera a que el equipo tenga con que y a que
    /// aparezca su ventana, para no lanzar decenas de navegadores de golpe.
    /// Si ya estaba abierta, solo le anade la pagina pedida.
    pub fn abrir_en_tanda(self: &Arc<Self>, id: &str, pagina: Option<&str>) -> Result<(), Falla> {
        let pagina = pagina.map(validar_url).transpose()?;
        let activa = |foto: &Foto| {
            let abiertas = tomar(&self.abiertas);
            abiertas
                .get(id)
                .map(|a| (a.activa(foto), foto.tiene(a.pid)))
        };
        let ya = activa(&Foto::tomar()).is_some_and(|(activa, _)| activa);
        if ya && pagina.is_none() {
            return Ok(());
        }
        if !ya {
            self.esperar_componentes(id);
            equipo::esperar_recursos(|| {
                // Si se acaba de hacer, repetirlo solo daria trabajo al disco.
                let mut ultimo = tomar(&self.aliviado);
                if ultimo.is_none_or(|t| t.elapsed() > ENTRE_ALIVIOS) {
                    let pids: Vec<_> = self.abiertas().iter().map(|a| a.1).collect();
                    launcher::aliviar(&pids);
                    *ultimo = Some(Instant::now());
                }
            })?;
        }
        self.abrir_en(id, false, pagina.as_deref())?;
        let inicio = Instant::now();
        while inicio.elapsed() < ARRANQUE
            && activa(&Foto::tomar()).is_some_and(|(_, ventana)| !ventana)
        {
            thread::sleep(Duration::from_millis(100));
        }
        Ok(())
    }

    /// Crea y abre una sesion que se borra sola al cerrarla.
    pub fn abrir_temporal(self: &Arc<Self>, datos: DatosSesion) -> Result<Sesion, Falla> {
        let sesion = tomar(&self.almacen).crear(datos, true)?;
        if let Err(e) = self.abrir(&sesion.id, false) {
            let _ = self.eliminar(&sesion.id);
            return Err(e);
        }
        Ok(sesion)
    }

    /// Guarda una temporal con sus cuentas. Sus datos se mueven cuando se cierre.
    pub fn conservar(self: &Arc<Self>, id: &str, datos: DatosSesion) -> Result<Sesion, Falla> {
        let _op = tomar(&self.operacion);
        let sesion = tomar(&self.almacen).conservar(id, datos)?;
        if self.pid(&sesion)?.is_none() {
            self.recoger(&sesion, ESPERA_BORRADO);
        }
        Ok(sesion)
    }

    /// Crea otra sesion con la misma configuracion y sin ningun dato.
    pub fn duplicar(&self, id: &str, sufijo: &str) -> Result<Sesion, Falla> {
        tomar(&self.almacen).duplicar(id, sufijo)
    }

    pub fn editar(&self, id: &str, datos: DatosSesion) -> Result<Sesion, Falla> {
        let _op = tomar(&self.operacion);
        let actual = self.sesion(id)?;
        if actual.navegador != datos.navegador && self.carpeta(&actual).exists() {
            return Err("con_datos".into());
        }
        tomar(&self.almacen).editar(id, datos)
    }

    /// Abre la sesion, o enfoca su ventana si ya estaba abierta.
    pub fn abrir(self: &Arc<Self>, id: &str, nueva_ventana: bool) -> Result<Apertura, Falla> {
        self.abrir_en(id, nueva_ventana, None)
    }

    /// Abre la pagina en la sesion; si ya estaba abierta, en una pestana nueva.
    pub fn abrir_pagina(self: &Arc<Self>, id: &str, pagina: &str) -> Result<Apertura, Falla> {
        self.abrir_en(id, false, Some(&validar_url(pagina)?))
    }

    /// Carpeta de otra sesion de Brave con las listas de bloqueo ya descargadas.
    fn con_componentes(&self) -> Option<PathBuf> {
        let sesiones = tomar(&self.almacen).sesiones().to_vec();
        sesiones
            .iter()
            .filter(|s| s.navegador == Navegador::Brave && !s.temporal)
            .map(|s| self.carpeta(s))
            .find(|c| componentes::listos(c))
    }

    /// Si otra sesion de Brave las esta descargando, conviene esperarla: con muchas sesiones
    /// nuevas se ahorran gigas.
    fn esperar_componentes(&self, id: &str) {
        let estrena = |s: &Sesion| s.navegador == Navegador::Brave && !self.carpeta(s).exists();
        if !self.sesion(id).is_ok_and(|s| estrena(&s)) {
            return;
        }
        let inicio = Instant::now();
        while inicio.elapsed() < ESPERA_COMPONENTES && self.con_componentes().is_none() {
            let abiertas: Vec<_> = self.abiertas().into_iter().map(|(id, _)| id).collect();
            let hay_otra = tomar(&self.almacen).sesiones().iter().any(|s| {
                s.navegador == Navegador::Brave && !s.temporal && abiertas.contains(&s.id)
            });
            if !hay_otra {
                return;
            }
            thread::sleep(Duration::from_millis(500));
        }
    }

    /// Con `pagina`, una sesion ya abierta la muestra en una pestana nueva.
    fn abrir_en(
        self: &Arc<Self>,
        id: &str,
        nueva_ventana: bool,
        pagina: Option<&str>,
    ) -> Result<Apertura, Falla> {
        self.esperar_apagado(id);
        let _op = tomar(&self.operacion);
        let sesion = self.sesion(id)?;
        let pid = self.pid(&sesion)?;
        if pid.is_none() && !sesion.temporal {
            self.recoger(&sesion, Duration::ZERO);
        }
        let carpeta = self.carpeta(&sesion);
        if let (Some(pid), false) = (pid, nueva_ventana || pagina.is_some()) {
            if launcher::enfocar(pid) {
                return Ok(Apertura::Enfocada);
            }
            if tomar(&self.abiertas)
                .get(id)
                .is_some_and(Abierta::arrancando)
            {
                return Ok(Apertura::Abriendo);
            }
            launcher::rescatar(pid);
            if launcher::enfocar(pid) {
                return Ok(Apertura::Enfocada);
            }
        }
        if sesion.navegador == Navegador::Brave && !carpeta.exists() {
            if let Some(Err(e)) = self
                .con_componentes()
                .map(|o| componentes::copiar(&o, &carpeta))
            {
                eprintln!("No se pudieron reutilizar los componentes: {e}");
            }
        }
        std::fs::create_dir_all(&carpeta).map_err(|e| falla("carpeta_datos", e))?;
        let nuevo = launcher::abrir(
            &sesion,
            &carpeta,
            nueva_ventana,
            carpeta.join(ENCOGIDA).exists(),
            pagina,
        )?;
        // Si ya habia un proceso, el nuevo solo le pasa el encargo y termina.
        if pid.is_none() {
            self.registrar(&sesion, nuevo);
        }
        if let Err(e) = tomar(&self.almacen).marcar_uso(id) {
            eprintln!("No se pudo anotar el ultimo uso: {e:?}");
        }
        Ok(Apertura::Abierta)
    }

    /// Pide al navegador que cierre las ventanas de la sesion.
    pub fn cerrar(&self, id: &str) {
        if let Some(a) = tomar(&self.abiertas).get(id) {
            launcher::cerrar(a.pid);
        }
    }

    /// Comprueba las ventanas. Devuelve si cambio el conjunto de sesiones abiertas.
    pub fn refrescar(&self) -> bool {
        let foto = Foto::tomar();
        let mut activas = Vec::new();
        for (id, a) in tomar(&self.abiertas).iter_mut() {
            a.vista |= foto.tiene(a.pid);
            if a.activa(&foto) {
                activas.push(id.clone());
            }
        }
        activas.sort();
        let mut ultimas = tomar(&self.ultimas);
        let cambio = *ultimas != activas;
        *ultimas = activas;
        let guardadas: Vec<_> = {
            let almacen = tomar(&self.almacen);
            let es_guardada = |id: &&String| almacen.buscar(id).is_ok_and(|s| !s.temporal);
            ultimas.iter().filter(es_guardada).cloned().collect()
        };
        tomar(&self.recientes).observar(&guardadas) || cambio
    }

    /// Las que se usaban juntas la ultima vez y aun existen, en el orden de la lista.
    pub fn recientes(&self) -> Vec<String> {
        let recientes = tomar(&self.recientes).leer().to_vec();
        tomar(&self.almacen)
            .sesiones()
            .iter()
            .filter(|s| !s.temporal && recientes.contains(&s.id))
            .map(|s| s.id.clone())
            .collect()
    }

    pub fn mover(&self, id: &str, grupo: u8, antes: Option<&str>) -> Result<(), Falla> {
        tomar(&self.almacen).mover(id, grupo, antes)
    }

    /// Id y proceso de cada sesion abierta.
    pub fn abiertas(&self) -> Vec<(String, u32)> {
        tomar(&self.abiertas)
            .iter()
            .map(|(id, a)| (id.clone(), a.pid))
            .collect()
    }

    pub fn marcar_encogida(&self, id: &str, encogida: bool) {
        let Ok(sesion) = self.sesion(id) else { return };
        let marca = self.carpeta(&sesion).join(ENCOGIDA);
        let _ = if encogida {
            std::fs::write(marca, "")
        } else {
            std::fs::remove_file(marca)
        };
    }

    /// Borra cookies, cuentas e historial, pero conserva la sesion en la lista.
    pub fn vaciar(self: &Arc<Self>, id: &str) -> Result<(), Falla> {
        self.esperar_apagado(id);
        let _op = tomar(&self.operacion);
        self.borrar_datos(&self.sesion(id)?)
    }

    pub fn eliminar(self: &Arc<Self>, id: &str) -> Result<(), Falla> {
        self.esperar_apagado(id);
        let _op = tomar(&self.operacion);
        self.borrar_datos(&self.sesion(id)?)?;
        tomar(&self.almacen).quitar(id)
    }

    /// Libera espacio sin cerrar las cuentas.
    pub fn limpiar_cache(self: &Arc<Self>, id: &str) -> Result<(), Falla> {
        self.esperar_apagado(id);
        let _op = tomar(&self.operacion);
        let sesion = self.sesion(id)?;
        if self.pid(&sesion)?.is_some() {
            return Err(falla("abierta", &sesion.nombre));
        }
        cleanup::limpiar_cache(&self.base, self.grupo(&sesion), id, ESPERA_BORRADO)
    }

    pub fn medir(&self) -> HashMap<String, Tamano> {
        let sesiones = tomar(&self.almacen).sesiones().to_vec();
        sesiones
            .into_iter()
            .map(|s| {
                let tamano = cleanup::medir(&self.base, self.grupo(&s), &s.id);
                (s.id, tamano)
            })
            .collect()
    }

    /// Tras cerrar su ultima ventana, el navegador puede tardar unos segundos en terminar.
    /// Mientras tanto no se deben borrar sus datos ni pedirle ventanas nuevas: las ignoraria.
    /// Espera sin bloquear las demas sesiones.
    fn esperar_apagado(&self, id: &str) {
        let inicio = Instant::now();
        while inicio.elapsed() < ESPERA_CIERRE
            && tomar(&self.abiertas)
                .get(id)
                .is_some_and(|a| !a.activa(&Foto::tomar()))
        {
            thread::sleep(Duration::from_millis(100));
        }
    }

    fn borrar_datos(self: &Arc<Self>, sesion: &Sesion) -> Result<(), Falla> {
        if self.pid(sesion)?.is_some() {
            return Err(falla("abierta", &sesion.nombre));
        }
        cleanup::borrar(&self.base, self.grupo(sesion), &sesion.id, ESPERA_BORRADO)
    }

    /// PID del navegador de la sesion. Si no se conocia, lo busca en el sistema.
    fn pid(self: &Arc<Self>, sesion: &Sesion) -> Result<Option<u32>, Falla> {
        if let Some(a) = tomar(&self.abiertas).get(&sesion.id) {
            return Ok(Some(a.pid));
        }
        let pid = Procesos::leer()?.de(&self.carpeta(sesion));
        if let Some(pid) = pid {
            self.registrar(sesion, pid);
        }
        Ok(pid)
    }

    fn registrar(self: &Arc<Self>, sesion: &Sesion, pid: u32) {
        let Some(vigilado) = Vigilado::nuevo(pid) else {
            return;
        };
        tomar(&self.abiertas).insert(
            sesion.id.clone(),
            Abierta {
                pid,
                desde: Instant::now(),
                vista: false,
            },
        );
        let (motor, id) = (Arc::clone(self), sesion.id.clone());
        thread::spawn(move || {
            vigilado.esperar();
            {
                let mut abiertas = tomar(&motor.abiertas);
                if abiertas.get(&id).is_some_and(|a| a.pid == pid) {
                    abiertas.remove(&id);
                }
            }
            drop(vigilado);
            // El navegador puede reiniciarse solo, por ejemplo al actualizarse.
            thread::sleep(Duration::from_millis(700));
            // Windows puede retener archivos un rato si el equipo esta cargado: se insiste sin
            // bloquear las demas sesiones. Si aun asi no se puede, se repite al arrancar.
            for _ in 0..INTENTOS_RECOGER {
                let op = tomar(&motor.operacion);
                // Se lee de nuevo: pudo guardarse, eliminarse o abrirse otra vez.
                let recogida = match motor.sesion(&id) {
                    Ok(sesion) => match motor.pid(&sesion) {
                        Ok(Some(_)) => return,
                        Ok(None) => motor.recoger(&sesion, Duration::ZERO),
                        Err(_) => false,
                    },
                    Err(_) => true,
                };
                drop(op);
                if recogida {
                    break;
                }
                thread::sleep(Duration::from_secs(1));
            }
            (motor.al_cerrar)(&id);
            cleanup::vaciar_papelera(&motor.base);
        });
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use std::sync::mpsc;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, PostMessageW, ShowWindow, SW_HIDE, SW_MINIMIZE, WM_CLOSE,
    };

    fn datos(navegador: Navegador) -> DatosSesion {
        DatosSesion {
            nombre: "Prueba".into(),
            color: "#3e63dd".into(),
            navegador,
            ..DatosSesion::default()
        }
    }

    fn hasta(que: &str, condicion: impl Fn() -> bool) {
        let inicio = Instant::now();
        while !condicion() {
            assert!(
                inicio.elapsed() < Duration::from_secs(20),
                "tiempo agotado: {que}"
            );
            thread::sleep(Duration::from_millis(100));
        }
    }

    #[test]
    fn cambiar_de_navegador_exige_vaciar_los_datos() {
        let dir = tempfile::tempdir().unwrap();
        let m = Motor::iniciar(dir.path(), |_| {}).unwrap();
        let s = m.crear(datos(Navegador::Chrome)).unwrap();
        m.editar(&s.id, datos(Navegador::Edge)).unwrap();
        std::fs::create_dir_all(dir.path().join("sessions").join(&s.id)).unwrap();
        assert!(m.editar(&s.id, datos(Navegador::Chrome)).is_err());
        m.vaciar(&s.id).unwrap();
        m.editar(&s.id, datos(Navegador::Chrome)).unwrap();
        m.eliminar(&s.id).unwrap();
        assert!(m.listar().is_empty());
        assert!(m.abrir(&s.id, false).is_err());
    }

    #[test]
    fn al_arrancar_recoge_las_temporales() {
        let dir = tempfile::tempdir().unwrap();
        let m = Motor::iniciar(dir.path(), |_| {}).unwrap();
        let crear = |temporal| {
            let s = tomar(&m.almacen)
                .crear(datos(Navegador::Chrome), temporal)
                .unwrap();
            std::fs::create_dir_all(m.carpeta(&s)).unwrap();
            std::fs::write(m.carpeta(&s).join("Cookies"), &s.id).unwrap();
            s
        };
        let (fija, huerfana, en_uso, guardada) =
            (crear(false), crear(true), crear(true), crear(true));
        assert!(m.carpeta(&huerfana).starts_with(dir.path().join("temp")));
        // Como si la app muriera despues de elegir guardarla y antes de cerrarla.
        tomar(&m.almacen)
            .conservar(&guardada.id, datos(Navegador::Chrome))
            .unwrap();
        let suelta = dir.path().join("temp/0123456789abcdef0123456789abcdef");
        std::fs::create_dir_all(&suelta).unwrap();
        let abierto = std::fs::File::open(m.carpeta(&en_uso).join("Cookies")).unwrap();

        let ids = |m: &Motor| {
            m.listar()
                .into_iter()
                .map(|v| v.sesion.id)
                .collect::<Vec<_>>()
        };
        let m = Motor::iniciar(dir.path(), |_| {}).unwrap();
        assert_eq!(
            ids(&m),
            [&fija.id, &en_uso.id, &guardada.id].map(Clone::clone)
        );
        let cookies = dir
            .path()
            .join("sessions")
            .join(&guardada.id)
            .join("Cookies");
        assert_eq!(std::fs::read_to_string(cookies).unwrap(), guardada.id);
        assert!(m.carpeta(&fija).join("Cookies").exists());
        assert!(!suelta.exists());

        drop(abierto);
        let m = Motor::iniciar(dir.path(), |_| {}).unwrap();
        assert_eq!(ids(&m), [fija.id, guardada.id]);
        assert_eq!(
            std::fs::read_dir(dir.path().join("temp")).unwrap().count(),
            0
        );
    }

    /// Recorre el ciclo completo con el navegador real.
    fn ciclo(navegador: Navegador) {
        let dir = tempfile::Builder::new()
            .prefix("msn con espacios ")
            .tempdir()
            .unwrap();
        let (tx, cerradas) = mpsc::channel();
        let tx = Mutex::new(tx);
        let m =
            Motor::iniciar(dir.path(), move |id| drop(tomar(&tx).send(id.to_string()))).unwrap();
        let s = m.crear(datos(navegador)).unwrap();
        let carpeta = m.carpeta(&s);

        assert_eq!(m.abrir(&s.id, false).unwrap(), Apertura::Abierta);
        assert_ne!(
            m.abrir(&s.id, false).unwrap(),
            Apertura::Abierta,
            "un doble clic no abre dos"
        );
        let pid = m.pid(&s).unwrap().unwrap();
        hasta("primera ventana", || launcher::ventanas(pid).len() == 1);
        assert!(m.listar()[0].abierta && m.listar()[0].sesion.ultimo_uso.is_some());

        // Un motor nuevo, como tras reiniciar la app, la reconoce.
        let otro = Motor::iniciar(dir.path(), |_| {}).unwrap();
        assert!(otro.listar()[0].abierta);
        assert_eq!(otro.pid(&s), Ok(Some(pid)));

        // Si la app murio minimizada con el mosaico, sus ventanas quedan ocultas: se rescatan.
        unsafe { ShowWindow(launcher::ventanas(pid)[0], SW_HIDE) };
        hasta("ocultar", || launcher::ventanas(pid).is_empty());
        Motor::iniciar(dir.path(), |_| {}).unwrap();
        hasta("rescatar", || launcher::ventanas(pid).len() == 1);

        // Enfocar restaura la ventana minimizada y no crea otra.
        let v = launcher::ventanas(pid)[0];
        unsafe { ShowWindow(v, SW_MINIMIZE) };
        hasta("minimizar", || unsafe { IsIconic(v) } != 0);
        assert_eq!(m.abrir(&s.id, false).unwrap(), Apertura::Enfocada);
        hasta("restaurar", || unsafe { IsIconic(v) } == 0);
        assert_eq!(launcher::ventanas(pid).len(), 1);

        assert_eq!(m.abrir(&s.id, true).unwrap(), Apertura::Abierta);
        hasta("segunda ventana", || launcher::ventanas(pid).len() == 2);

        assert!(m.eliminar(&s.id).unwrap_err().codigo == "abierta");
        assert!(carpeta.exists());

        hasta("cerrar", || {
            for v in launcher::ventanas(pid) {
                unsafe { PostMessageW(v, WM_CLOSE, 0, 0) };
            }
            thread::sleep(Duration::from_millis(400));
            !m.listar()[0].abierta
        });
        assert_eq!(
            cerradas.recv_timeout(Duration::from_secs(10)).unwrap(),
            s.id
        );
        m.eliminar(&s.id).unwrap();
        assert!(!carpeta.exists() && m.listar().is_empty());
    }

    #[test]
    #[ignore = "abre ventanas reales"]
    fn ciclo_completo_brave() {
        ciclo(Navegador::Brave);
    }

    #[test]
    #[ignore = "abre ventanas reales"]
    fn ciclo_completo_chrome() {
        ciclo(Navegador::Chrome);
    }

    #[test]
    #[ignore = "abre ventanas reales"]
    fn ciclo_completo_edge() {
        ciclo(Navegador::Edge);
    }
}
