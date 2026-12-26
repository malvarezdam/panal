//! Deteccion de los navegadores instalados.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Navegador {
    #[default]
    Brave,
    Chrome,
    Edge,
}

#[derive(Clone, Debug, Serialize)]
pub struct Instalado {
    pub navegador: Navegador,
    pub ruta: PathBuf,
}

impl Navegador {
    /// Orden de preferencia para muchas sesiones, segun `pruebas/consumo.mjs`: Brave es el que
    /// menos RAM y CPU usa. El primero instalado es el recomendado.
    pub const TODOS: [Navegador; 3] = [Navegador::Brave, Navegador::Chrome, Navegador::Edge];

    pub fn nombre(self) -> &'static str {
        match self {
            Navegador::Brave => "Brave",
            Navegador::Chrome => "Google Chrome",
            Navegador::Edge => "Microsoft Edge",
        }
    }

    pub fn ejecutable(self) -> &'static str {
        match self {
            Navegador::Brave => "brave.exe",
            Navegador::Chrome => "chrome.exe",
            Navegador::Edge => "msedge.exe",
        }
    }

    fn subcarpeta(self) -> &'static str {
        match self {
            Navegador::Brave => r"BraveSoftware\Brave-Browser\Application",
            Navegador::Chrome => r"Google\Chrome\Application",
            Navegador::Edge => r"Microsoft\Edge\Application",
        }
    }

    /// Busca primero en el registro y despues en las rutas habituales.
    pub fn ruta(self) -> Option<PathBuf> {
        // Solo en desarrollo, para probar que pasa si se desinstala un navegador.
        #[cfg(debug_assertions)]
        if std::env::var("MULTISESION_SIN").is_ok_and(|n| n == self.ejecutable()) {
            return None;
        }
        let clave = format!(
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{}",
            self.ejecutable()
        );
        let registro = [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
            .into_iter()
            .filter_map(|raiz| {
                let valor: String = RegKey::predef(raiz)
                    .open_subkey(&clave)
                    .ok()?
                    .get_value("")
                    .ok()?;
                Some(PathBuf::from(valor.trim_matches('"')))
            });
        let habituales = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
            .into_iter()
            .filter_map(std::env::var_os)
            .map(|raiz| {
                PathBuf::from(raiz)
                    .join(self.subcarpeta())
                    .join(self.ejecutable())
            });
        registro
            .chain(habituales)
            .find(|ruta| ruta.is_absolute() && ruta.is_file())
    }
}

pub fn detectar() -> Vec<Instalado> {
    Navegador::TODOS
        .into_iter()
        .filter_map(|navegador| {
            Some(Instalado {
                navegador,
                ruta: navegador.ruta()?,
            })
        })
        .collect()
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn solo_devuelve_ejecutables_que_existen() {
        for i in detectar() {
            assert!(i.ruta.is_file());
            assert!(i.ruta.ends_with(i.navegador.ejecutable()));
        }
    }
}
