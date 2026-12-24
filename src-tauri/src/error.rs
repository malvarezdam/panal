//! Errores con codigo. La interfaz los traduce al idioma elegido.

use serde::Serialize;

#[derive(Debug, PartialEq, Serialize)]
pub struct Falla {
    pub codigo: &'static str,
    /// Dato variable del mensaje: un nombre o el error del sistema.
    pub detalle: String,
}

pub fn falla(codigo: &'static str, detalle: impl ToString) -> Falla {
    Falla {
        codigo,
        detalle: detalle.to_string(),
    }
}

impl From<&'static str> for Falla {
    fn from(codigo: &'static str) -> Self {
        falla(codigo, "")
    }
}
