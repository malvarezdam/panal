//! Une el almacen, el lanzador y el borrado, y sabe que sesiones estan abiertas.

use crate::cleanup;
use crate::launcher::{self, Procesos, Vigilado};
use crate::store::{Almacen, DatosSesion, Sesion};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

/// Tiempo durante el que una sesion recien abierta puede no tener ventana todavia.
const ARRANQUE: Duration = Duration::from_secs(15);
const ESPERA_BORRADO: Duration = Duration::from_secs(5);

struct Abierta {
    pid: u32,
    desde: Instant,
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
    /// Impide, por ejemplo, abrir una sesion mientras se borra.
    operacion: Mutex<()>,
    al_cerrar: Box<dyn Fn(&str) + Send + Sync>,
}

fn tomar<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn grupo(sesion: &Sesion) -> &'static str {
    if sesion.temporal {
        "temp"
    } else {
        "sessions"
    }
}

impl Motor {
    /// `al_cerrar` recibe el id de cada sesion cuyo navegador termina.
    pub fn iniciar(
        base: &Path,
        al_cerrar: impl Fn(&str) + Send + Sync + 'static,
    ) -> Result<Arc<Self>, String> {
        let motor = Arc::new(Self {
            base: base.to_path_buf(),
            almacen: Mutex::new(Almacen::cargar(base)?),
            abiertas: Mutex::default(),
            operacion: Mutex::default(),
            al_cerrar: Box::new(al_cerrar),
        });
        // Reconoce las sesiones que quedaron abiertas de una ejecucion anterior.
        let procesos = Procesos::leer()?;
        for sesion in tomar(&motor.almacen).sesiones() {
            if let Some(pid) = procesos.de(&motor.carpeta(sesion)) {
                motor.registrar(sesion, pid);
            }
        }
        let base = motor.base.clone();
        thread::spawn(move || cleanup::vaciar_papelera(&base));
        Ok(motor)
    }

    fn carpeta(&self, sesion: &Sesion) -> PathBuf {
        self.base.join(grupo(sesion)).join(&sesion.id)
    }

    fn sesion(&self, id: &str) -> Result<Sesion, String> {
        tomar(&self.almacen).buscar(id).cloned()
    }

    pub fn listar(&self) -> Vec<Vista> {
        let abiertas = tomar(&self.abiertas);
        tomar(&self.almacen)
            .sesiones()
            .iter()
            .map(|s| Vista {
                sesion: s.clone(),
                abierta: abiertas.contains_key(&s.id),
                con_datos: self.carpeta(s).exists(),
            })
            .collect()
    }

    pub fn crear(&self, datos: DatosSesion) -> Result<Sesion, String> {
        tomar(&self.almacen).crear(datos, false)
    }

    /// Crea otra sesion con la misma configuracion y sin ningun dato.
    pub fn duplicar(&self, id: &str) -> Result<Sesion, String> {
        tomar(&self.almacen).duplicar(id)
    }

    pub fn editar(&self, id: &str, datos: DatosSesion) -> Result<Sesion, String> {
        let _op = tomar(&self.operacion);
        let actual = self.sesion(id)?;
        if actual.navegador != datos.navegador && self.carpeta(&actual).exists() {
            return Err("Para cambiar de navegador, primero vacía los datos de la sesión.".into());
        }
        tomar(&self.almacen).editar(id, datos)
    }

    /// Abre la sesion, o enfoca su ventana si ya estaba abierta.
    pub fn abrir(self: &Arc<Self>, id: &str, nueva_ventana: bool) -> Result<Apertura, String> {
        let _op = tomar(&self.operacion);
        let sesion = self.sesion(id)?;
        let carpeta = self.carpeta(&sesion);
        let pid = self.pid(&sesion)?;
        if let (Some(pid), false) = (pid, nueva_ventana) {
            if launcher::enfocar(pid) {
                return Ok(Apertura::Enfocada);
            }
            if tomar(&self.abiertas)
                .get(id)
                .is_some_and(|a| a.desde.elapsed() < ARRANQUE)
            {
                return Ok(Apertura::Abriendo);
            }
        }
        std::fs::create_dir_all(&carpeta)
            .map_err(|e| format!("No se pudo crear la carpeta de la sesión: {e}"))?;
        let nuevo = launcher::abrir(&sesion, &carpeta, nueva_ventana)?;
        // Si ya habia un proceso, el nuevo solo le pasa el encargo y termina.
        if pid.is_none() {
            self.registrar(&sesion, nuevo);
        }
        if let Err(e) = tomar(&self.almacen).marcar_uso(id) {
            eprintln!("No se pudo anotar el ultimo uso: {e}");
        }
        Ok(Apertura::Abierta)
    }

    /// Borra cookies, cuentas e historial, pero conserva la sesion en la lista.
    pub fn vaciar(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let _op = tomar(&self.operacion);
        self.borrar_datos(&self.sesion(id)?)
    }

    pub fn eliminar(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let _op = tomar(&self.operacion);
        self.borrar_datos(&self.sesion(id)?)?;
        tomar(&self.almacen).quitar(id)
    }

    fn borrar_datos(self: &Arc<Self>, sesion: &Sesion) -> Result<(), String> {
        if self.pid(sesion)?.is_some() {
            return Err(format!(
                "Cierra la sesión «{}» antes de borrar sus datos.",
                sesion.nombre
            ));
        }
        cleanup::borrar(&self.base, grupo(sesion), &sesion.id, ESPERA_BORRADO)
    }

    /// PID del navegador de la sesion. Si no se conocia, lo busca en el sistema.
    fn pid(self: &Arc<Self>, sesion: &Sesion) -> Result<Option<u32>, String> {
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
            },
        );
        let (motor, sesion) = (Arc::clone(self), sesion.clone());
        thread::spawn(move || {
            vigilado.esperar();
            {
                let mut abiertas = tomar(&motor.abiertas);
                if abiertas.get(&sesion.id).is_some_and(|a| a.pid == pid) {
                    abiertas.remove(&sesion.id);
                }
            }
            drop(vigilado);
            // El navegador puede reiniciarse solo, por ejemplo al actualizarse.
            thread::sleep(Duration::from_millis(700));
            let op = tomar(&motor.operacion);
            let sigue = matches!(motor.pid(&sesion), Ok(Some(_)));
            drop(op);
            if !sigue {
                (motor.al_cerrar)(&sesion.id);
            }
        });
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::browsers::Navegador;
    use std::sync::mpsc;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, PostMessageW, ShowWindow, SW_MINIMIZE, WM_CLOSE,
    };

    fn datos(navegador: Navegador) -> DatosSesion {
        DatosSesion {
            nombre: "Prueba".into(),
            color: "#3e63dd".into(),
            navegador,
            url_inicial: None,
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

        // Enfocar restaura la ventana minimizada y no crea otra.
        let v = launcher::ventanas(pid)[0];
        unsafe { ShowWindow(v, SW_MINIMIZE) };
        hasta("minimizar", || unsafe { IsIconic(v) } != 0);
        assert_eq!(m.abrir(&s.id, false).unwrap(), Apertura::Enfocada);
        hasta("restaurar", || unsafe { IsIconic(v) } == 0);
        assert_eq!(launcher::ventanas(pid).len(), 1);

        assert_eq!(m.abrir(&s.id, true).unwrap(), Apertura::Abierta);
        hasta("segunda ventana", || launcher::ventanas(pid).len() == 2);

        assert!(m.eliminar(&s.id).unwrap_err().contains("Cierra la sesión"));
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
    fn ciclo_completo_chrome() {
        ciclo(Navegador::Chrome);
    }

    #[test]
    #[ignore = "abre ventanas reales"]
    fn ciclo_completo_edge() {
        ciclo(Navegador::Edge);
    }
}
