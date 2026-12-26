//! Reutiliza en las sesiones nuevas de Brave las listas de bloqueo que otra ya descargo:
//! 10 MB por sesion en vez de 41. Son archivos publicos, iguales para todo el mundo; nunca
//! se copian cookies, cuentas, extensiones del usuario ni ajustes.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Brave descarga mas de 20 al estrenar una sesion. Con menos, aun no ha terminado.
const SUFICIENTES: usize = 15;
/// Sin cambios durante este tiempo se da la descarga por terminada.
const QUIETA: Duration = Duration::from_secs(6);

/// Carpetas de componentes: en la raiz de los datos, con un nombre de 32 letras de la «a» a la «p».
/// Las extensiones del usuario estan en otro sitio, dentro de cada perfil.
fn componentes(datos: &Path) -> Vec<PathBuf> {
    let es = |n: &str| n.len() == 32 && n.bytes().all(|b| matches!(b, b'a'..=b'p'));
    let entradas = fs::read_dir(datos).into_iter().flatten().flatten();
    entradas
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| es(&e.file_name().to_string_lossy()))
        .map(|e| e.path())
        .collect()
}

/// Indica si una sesion ya tiene todo descargado y sirve de origen.
pub fn listos(datos: &Path) -> bool {
    let lista = componentes(datos);
    lista.len() >= SUFICIENTES
        && lista.iter().all(|c| {
            let cambio = fs::metadata(c).and_then(|m| m.modified());
            cambio.is_ok_and(|t| t.elapsed().is_ok_and(|hace| hace > QUIETA))
        })
}

/// Copia los componentes. Si algo falla, Brave descargara lo que falte.
pub fn copiar(origen: &Path, destino: &Path) -> io::Result<()> {
    fs::create_dir_all(destino)?;
    for componente in componentes(origen) {
        let nombre = componente.file_name().unwrap_or_default();
        // Con otro nombre hasta completarla, para no dejar una a medias.
        let provisional = destino.join("componente.tmp");
        copiar_carpeta(&componente, &provisional)?;
        fs::rename(&provisional, destino.join(nombre))?;
    }
    Ok(())
}

fn copiar_carpeta(origen: &Path, destino: &Path) -> io::Result<()> {
    fs::create_dir_all(destino)?;
    for entrada in fs::read_dir(origen)? {
        let entrada = entrada?;
        let (tipo, a) = (entrada.file_type()?, destino.join(entrada.file_name()));
        if tipo.is_dir() {
            copiar_carpeta(&entrada.path(), &a)?;
        } else if tipo.is_file() {
            fs::copy(entrada.path(), a)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn copia_solo_los_componentes() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        let id = "adcocjohghhfpidemphmcmlmhnfgikei";
        fs::create_dir_all(a.join(id).join("1.0")).unwrap();
        fs::write(a.join(id).join("1.0/lista.txt"), "x").unwrap();
        fs::create_dir_all(a.join("Default/Network")).unwrap();
        fs::write(a.join("Default/Network/Cookies"), "secreto").unwrap();
        fs::write(a.join("Local State"), "secreto").unwrap();
        assert!(!listos(&a), "le faltan componentes");
        copiar(&a, &b).unwrap();
        assert_eq!(
            fs::read_to_string(b.join(id).join("1.0/lista.txt")).unwrap(),
            "x"
        );
        assert_eq!(fs::read_dir(&b).unwrap().count(), 1);
    }
}
