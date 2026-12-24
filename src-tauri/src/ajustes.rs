//! Preferencias de la app, guardadas en `ajustes.json`, y el inicio con Windows.

use crate::atajos::{Atajos, Combinacion};
use crate::browsers::Navegador;
use crate::error::{falla, Falla};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

pub const ATAJO_PANEL: i32 = 1;
pub const ATAJO_TEMPORAL: i32 = 2;

/// Argumento con el que Windows arranca la app: solo el icono de la bandeja.
pub const OCULTA: &str = "--oculta";
const INICIO: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// La version de desarrollo no debe tocar el inicio de la version de uso.
const NOMBRE: &str = if cfg!(debug_assertions) {
    "MultiSesion-Net (dev)"
} else {
    "MultiSesion-Net"
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Ajustes {
    /// `None`: el del sistema.
    pub idioma: Option<String>,
    /// `None`: lo elige la interfaz.
    pub navegador_temporal: Option<Navegador>,
    pub atajo_panel: Option<String>,
    pub atajo_temporal: Option<String>,
}

impl Default for Ajustes {
    fn default() -> Self {
        Self {
            idioma: None,
            navegador_temporal: None,
            atajo_panel: Some("Ctrl+Alt+M".into()),
            atajo_temporal: Some("Ctrl+Alt+T".into()),
        }
    }
}

impl Ajustes {
    fn atajos(&self) -> [(i32, Option<&str>); 2] {
        [
            (ATAJO_PANEL, self.atajo_panel.as_deref()),
            (ATAJO_TEMPORAL, self.atajo_temporal.as_deref()),
        ]
    }
}

pub struct Preferencias {
    ruta: PathBuf,
    datos: Mutex<Ajustes>,
    atajos: Atajos,
}

impl Preferencias {
    /// Un archivo ausente o danado equivale a los valores iniciales.
    pub fn cargar(base: &Path, al_pulsar: impl Fn(i32) + Send + 'static) -> Self {
        let ruta = base.join("ajustes.json");
        let datos: Ajustes = fs::read(&ruta)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self {
            ruta,
            datos: Mutex::new(datos),
            atajos: Atajos::iniciar(al_pulsar),
        }
    }

    fn tomar(&self) -> MutexGuard<'_, Ajustes> {
        self.datos.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn leer(&self) -> Ajustes {
        self.tomar().clone()
    }

    /// Activa los atajos guardados. Devuelve los que ya usa otro programa.
    pub fn activar_atajos(&self) -> Vec<String> {
        let datos = self.tomar();
        datos
            .atajos()
            .into_iter()
            .filter_map(|(id, texto)| self.fijar(id, texto).err().map(|e| e.detalle))
            .collect()
    }

    fn fijar(&self, id: i32, texto: Option<&str>) -> Result<(), Falla> {
        let combinacion = match texto {
            Some(t) => Some(Combinacion::leer(t).ok_or_else(|| falla("atajo_invalido", t))?),
            None => None,
        };
        if self.atajos.fijar(id, combinacion) {
            Ok(())
        } else {
            Err(falla("atajo_ocupado", texto.unwrap_or_default()))
        }
    }

    /// Guarda y aplica los cambios. Si algo falla, todo queda como estaba.
    pub fn guardar(&self, nuevos: Ajustes) -> Result<(), Falla> {
        let mut datos = self.tomar();
        let aplicar = || {
            for (viejo, nuevo) in datos.atajos().into_iter().zip(nuevos.atajos()) {
                if viejo != nuevo {
                    self.fijar(nuevo.0, nuevo.1)?;
                }
            }
            self.escribir(&nuevos)
                .map_err(|e| falla("ajustes_guardar", e))
        };
        if let Err(e) = aplicar() {
            for (viejo, nuevo) in datos.atajos().into_iter().zip(nuevos.atajos()) {
                if viejo != nuevo {
                    let _ = self.fijar(viejo.0, viejo.1);
                }
            }
            return Err(e);
        }
        *datos = nuevos;
        Ok(())
    }

    fn escribir(&self, ajustes: &Ajustes) -> std::io::Result<()> {
        let provisional = self.ruta.with_extension("json.tmp");
        fs::write(&provisional, serde_json::to_vec_pretty(ajustes)?)?;
        fs::rename(&provisional, &self.ruta)
    }
}

pub fn inicia_con_windows() -> bool {
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(INICIO)
        .and_then(|k| k.get_value::<String, _>(NOMBRE))
        .is_ok()
}

/// Si el programa se movio de carpeta, Windows debe arrancar el de ahora.
pub fn corregir_inicio() {
    if inicia_con_windows() {
        if let Err(e) = iniciar_con_windows(true) {
            eprintln!("No se pudo corregir el inicio con Windows: {e:?}");
        }
    }
}

pub fn iniciar_con_windows(activo: bool) -> Result<(), Falla> {
    let cambiar = || {
        let (clave, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(INICIO)?;
        if activo {
            let exe = std::env::current_exe()?;
            clave.set_value(NOMBRE, &format!("\"{}\" {OCULTA}", exe.display()))
        } else {
            match clave.delete_value(NOMBRE) {
                Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            }
        }
    };
    cambiar().map_err(|e| falla("inicio", e))
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn guarda_y_deshace_si_el_atajo_esta_ocupado() {
        let dir = tempfile::tempdir().unwrap();
        let p = Preferencias::cargar(dir.path(), |_| {});
        assert_eq!(p.leer(), Ajustes::default());
        let con = |panel: Option<&str>, temporal: Option<&str>| Ajustes {
            idioma: Some("en".into()),
            atajo_panel: panel.map(Into::into),
            atajo_temporal: temporal.map(Into::into),
            ..Ajustes::default()
        };
        let buenos = con(Some("Ctrl+Alt+Shift+F6"), None);
        p.guardar(buenos.clone()).unwrap();

        // El segundo repite la combinacion del primero.
        let malos = con(Some("Ctrl+Alt+Shift+F7"), Some("Ctrl+Alt+Shift+F7"));
        assert_eq!(p.guardar(malos).unwrap_err().codigo, "atajo_ocupado");
        assert_eq!(
            p.guardar(con(Some("Ctrl+C"), None)).unwrap_err().codigo,
            "atajo_invalido"
        );
        assert_eq!(p.leer(), buenos);

        let otra = Preferencias::cargar(dir.path(), |_| {});
        assert_eq!(otra.leer(), buenos, "persiste, incluido el atajo quitado");
        assert_eq!(otra.activar_atajos(), ["Ctrl+Alt+Shift+F6"], "ocupado");

        // Si no se puede escribir, por ejemplo con el disco lleno, no cambia nada.
        fs::create_dir(dir.path().join("ajustes.json.tmp")).unwrap();
        let sin_atajos = con(None, None);
        assert_eq!(p.guardar(sin_atajos).unwrap_err().codigo, "ajustes_guardar");
        assert_eq!(p.leer(), buenos);
        assert_eq!(otra.activar_atajos().len(), 1, "el atajo sigue activo");

        fs::write(dir.path().join("ajustes.json"), "{ mal").unwrap();
        let danado = Preferencias::cargar(dir.path(), |_| {});
        assert_eq!(danado.leer(), Ajustes::default());
    }
}
