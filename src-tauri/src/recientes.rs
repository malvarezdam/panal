//! Recuerda que sesiones se usaban juntas, para reabrirlas de una vez otro dia.
//!
//! Al apagar el equipo, los navegadores se cierran poco a poco y antes que la app. Por eso
//! solo cuenta un conjunto que se mantuvo un rato, y cerrarlas todas no borra el recuerdo.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const ESTABLE: Duration = Duration::from_secs(60);

pub struct Recientes {
    ruta: PathBuf,
    guardadas: Vec<String>,
    vistas: Vec<String>,
    desde: Instant,
    estable: Duration,
}

impl Recientes {
    /// Un archivo ausente o danado equivale a no recordar nada.
    pub fn cargar(base: &Path) -> Self {
        let ruta = base.join("recientes.json");
        let guardadas = fs::read(&ruta)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        // Solo en desarrollo, para no esperar un minuto en las pruebas.
        #[cfg(debug_assertions)]
        let estable = std::env::var("MULTISESION_ESTABLE")
            .ok()
            .and_then(|s| s.parse().ok())
            .map_or(ESTABLE, Duration::from_secs);
        #[cfg(not(debug_assertions))]
        let estable = ESTABLE;
        Self {
            ruta,
            guardadas,
            vistas: Vec::new(),
            desde: Instant::now(),
            estable,
        }
    }

    pub fn leer(&self) -> &[String] {
        &self.guardadas
    }

    /// Recibe las abiertas, siempre en el mismo orden. Devuelve si cambio el recuerdo.
    pub fn observar(&mut self, abiertas: &[String]) -> bool {
        if self.vistas != abiertas {
            self.vistas = abiertas.to_vec();
            self.desde = Instant::now();
        }
        if abiertas.is_empty() || self.guardadas == abiertas || self.desde.elapsed() < self.estable
        {
            return false;
        }
        self.guardadas = abiertas.to_vec();
        let provisional = self.ruta.with_extension("json.tmp");
        let escrito = serde_json::to_vec(&self.guardadas)
            .map_err(Into::into)
            .and_then(|json| fs::write(&provisional, json))
            .and_then(|_| fs::rename(&provisional, &self.ruta));
        if let Err(e) = escrito {
            eprintln!("No se pudieron recordar las sesiones abiertas: {e}");
        }
        true
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn recuerda_lo_que_se_mantuvo_abierto() {
        let dir = tempfile::tempdir().unwrap();
        let ids = |l: &[&str]| l.iter().map(ToString::to_string).collect::<Vec<_>>();
        let mut r = Recientes::cargar(dir.path());
        r.estable = Duration::from_millis(200);
        let todas = ids(&["a", "b", "c"]);
        assert!(!r.observar(&todas), "aun no es estable");
        std::thread::sleep(Duration::from_millis(250));
        assert!(r.observar(&todas));
        // Se cierran de una en una, como al apagar.
        for quedan in [&todas[..2], &todas[..1], &[]] {
            assert!(!r.observar(quedan));
        }
        std::thread::sleep(Duration::from_millis(250));
        assert!(!r.observar(&[]));
        assert_eq!(r.leer(), todas);
        assert_eq!(Recientes::cargar(dir.path()).leer(), todas);
        fs::write(dir.path().join("recientes.json"), "{ mal").unwrap();
        assert!(Recientes::cargar(dir.path()).leer().is_empty());
    }
}
