//! Borrado seguro de las carpetas de datos.
//!
//! La carpeta se mueve primero a `papelera`. Windows impide moverla si algun archivo
//! sigue en uso, asi que nunca queda una sesion borrada a medias.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::{Duration, Instant};

const PAPELERA: &str = "papelera";

pub fn id_valido(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Borra `base/grupo/id`. Reintenta hasta `limite` si hay archivos en uso.
pub fn borrar(base: &Path, grupo: &str, id: &str, limite: Duration) -> Result<(), String> {
    let Some(origen) = comprobar(base, grupo, id)? else {
        return Ok(());
    };
    let papelera = base.join(PAPELERA);
    fs::create_dir_all(&papelera).map_err(|e| format!("No se pudo preparar el borrado: {e}"))?;
    let destino = papelera.join(uuid::Uuid::new_v4().simple().to_string());

    let inicio = Instant::now();
    while let Err(e) = fs::rename(&origen, &destino) {
        if inicio.elapsed() >= limite {
            return Err(format!(
                "Hay archivos de la sesión en uso. Ciérrala e inténtalo de nuevo. ({e})"
            ));
        }
        sleep(Duration::from_millis(200));
    }
    // La sesion ya no tiene datos. Si queda algo, `vaciar_papelera` lo intenta al arrancar.
    let _ = fs::remove_dir_all(&destino);
    Ok(())
}

/// Termina borrados que quedaron a medias en una ejecucion anterior.
pub fn vaciar_papelera(base: &Path) {
    let Ok(entradas) = fs::read_dir(base.join(PAPELERA)) else {
        return;
    };
    for entrada in entradas.flatten() {
        if let Ok(Some(ruta)) = comprobar(base, PAPELERA, &entrada.file_name().to_string_lossy()) {
            let _ = fs::remove_dir_all(ruta);
        }
    }
}

/// Devuelve la ruta solo si es una carpeta real situada justo en `base/grupo`.
fn comprobar(base: &Path, grupo: &str, id: &str) -> Result<Option<PathBuf>, String> {
    let rechazo =
        || "Se canceló el borrado: la carpeta no pertenece a MultiSesion-Net.".to_string();
    if !id_valido(id) {
        return Err(rechazo());
    }
    let ruta = base.join(grupo).join(id);
    let meta = match fs::symlink_metadata(&ruta) {
        Ok(m) => m,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("No se pudo comprobar la carpeta: {e}")),
    };
    // `is_dir` es falso para enlaces simbolicos y uniones de carpetas.
    let real = fs::canonicalize(&ruta).map_err(|_| rechazo())?;
    let esperada = fs::canonicalize(base)
        .map_err(|_| rechazo())?
        .join(grupo)
        .join(id);
    if !meta.is_dir() || real != esperada {
        return Err(rechazo());
    }
    Ok(Some(ruta))
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use std::process::Command;

    const ID: &str = "0123456789abcdef0123456789abcdef";
    const YA: Duration = Duration::ZERO;

    fn union(enlace: &Path, destino: &Path) {
        let ok = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(enlace)
            .arg(destino)
            .output()
            .unwrap();
        assert!(ok.status.success());
    }

    #[test]
    fn borra_la_carpeta_y_no_las_vecinas() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (
            dir.path().join("sessions").join(ID),
            dir.path().join("sessions/otra"),
        );
        fs::create_dir_all(a.join("Default")).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("Default/Cookies"), "x").unwrap();
        borrar(dir.path(), "sessions", ID, YA).unwrap();
        assert!(!a.exists() && b.exists());
        assert_eq!(fs::read_dir(dir.path().join(PAPELERA)).unwrap().count(), 0);
        borrar(dir.path(), "sessions", ID, YA).expect("borrar algo inexistente no es un error");
    }

    #[test]
    fn rechaza_nombres_que_no_son_un_id() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("sessions")).unwrap();
        fs::write(dir.path().join("intacto"), "x").unwrap();
        for malo in [
            "",
            ".",
            "..",
            r"..\..",
            "C:\\Windows",
            &ID[1..],
            &ID.to_uppercase(),
            &format!("{ID}\\.."),
        ] {
            assert!(borrar(dir.path(), "sessions", malo, YA).is_err(), "{malo}");
        }
        assert!(dir.path().join("intacto").exists() && dir.path().join("sessions").exists());
    }

    #[test]
    fn no_sigue_uniones_fuera_de_la_carpeta() {
        let dir = tempfile::tempdir().unwrap();
        let ajena = tempfile::tempdir().unwrap();
        fs::write(ajena.path().join("importante"), "x").unwrap();

        // La propia sesion es una union.
        fs::create_dir_all(dir.path().join("sessions")).unwrap();
        union(&dir.path().join("sessions").join(ID), ajena.path());
        assert!(borrar(dir.path(), "sessions", ID, YA).is_err());

        // El grupo entero es una union.
        fs::create_dir_all(ajena.path().join(ID)).unwrap();
        union(&dir.path().join("temp"), ajena.path());
        assert!(borrar(dir.path(), "temp", ID, YA).is_err());

        // Hay una union dentro de una sesion legitima: se borra el enlace, no su destino.
        let id2 = ID.replace('0', "a");
        let sesion = dir.path().join("sessions").join(&id2);
        fs::create_dir_all(&sesion).unwrap();
        union(&sesion.join("enlace"), ajena.path());
        borrar(dir.path(), "sessions", &id2, YA).unwrap();
        assert!(!sesion.exists());
        assert!(ajena.path().join("importante").exists() && ajena.path().join(ID).exists());
    }

    #[test]
    fn si_hay_archivos_en_uso_no_borra_nada() {
        let dir = tempfile::tempdir().unwrap();
        let sesion = dir.path().join("sessions").join(ID);
        fs::create_dir_all(&sesion).unwrap();
        fs::write(sesion.join("otro"), "x").unwrap();
        let abierto = fs::File::create(sesion.join("Cookies")).unwrap();
        assert!(borrar(dir.path(), "sessions", ID, YA).is_err());
        assert!(sesion.join("otro").exists());
        drop(abierto);
        borrar(dir.path(), "sessions", ID, Duration::from_secs(3)).unwrap();
        assert!(!sesion.exists());
    }

    #[test]
    fn vacia_la_papelera_al_arrancar() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(PAPELERA).join(ID)).unwrap();
        fs::create_dir_all(dir.path().join(PAPELERA).join("ajena")).unwrap();
        vaciar_papelera(dir.path());
        assert!(!dir.path().join(PAPELERA).join(ID).exists());
        assert!(dir.path().join(PAPELERA).join("ajena").exists());
    }
}
