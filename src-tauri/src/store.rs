//! Lista de sesiones guardada en `sessions.json`.

use crate::browsers::Navegador;
use crate::error::{falla, Falla};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Url;

const VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sesion {
    pub id: String,
    pub nombre: String,
    pub color: String,
    pub navegador: Navegador,
    pub url_inicial: Option<String>,
    pub temporal: bool,
    pub creada: u64,
    pub ultimo_uso: Option<u64>,
}

/// Lo que el usuario puede escribir al crear o editar una sesion.
#[derive(Clone, Debug, Deserialize)]
pub struct DatosSesion {
    pub nombre: String,
    pub color: String,
    pub navegador: Navegador,
    pub url_inicial: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Archivo {
    version: u32,
    /// El orden de la lista es el orden en que se muestran.
    sesiones: Vec<Sesion>,
}

pub struct Almacen {
    ruta: PathBuf,
    sesiones: Vec<Sesion>,
}

impl Almacen {
    /// Lee la lista. Si el archivo esta danado, lo aparta y recupera la copia `.bak`.
    pub fn cargar(base: &Path) -> Result<Self, Falla> {
        fs::create_dir_all(base).map_err(|e| falla("carpeta_datos", e))?;
        let ruta = base.join("sessions.json");
        let copia = ruta.with_extension("json.bak");
        let sesiones = match leer(&ruta) {
            Ok(Some(sesiones)) => sesiones,
            Err(Lectura::Fatal(e)) => return Err(e),
            principal => match leer(&copia) {
                Ok(Some(sesiones)) => {
                    if principal.is_err() {
                        fs::rename(&ruta, base.join("sessions.danado.json"))
                            .map_err(|e| falla("lista_guardar", e))?;
                    }
                    fs::copy(&copia, &ruta).map_err(|e| falla("lista_guardar", e))?;
                    sesiones
                }
                Ok(None) if principal.is_ok() => Vec::new(),
                // No se sobrescribe nada: el usuario aun podria rescatar el archivo.
                _ => return Err("lista_danada".into()),
            },
        };
        Ok(Self { ruta, sesiones })
    }

    pub fn sesiones(&self) -> &[Sesion] {
        &self.sesiones
    }

    pub fn buscar(&self, id: &str) -> Result<&Sesion, Falla> {
        self.sesiones
            .iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "no_existe".into())
    }

    pub fn crear(&mut self, datos: DatosSesion, temporal: bool) -> Result<Sesion, Falla> {
        let datos = validar(datos)?;
        let sesion = Sesion {
            id: uuid::Uuid::new_v4().simple().to_string(),
            nombre: datos.nombre,
            color: datos.color,
            navegador: datos.navegador,
            url_inicial: datos.url_inicial,
            temporal,
            creada: ahora(),
            ultimo_uso: None,
        };
        let nueva = sesion.clone();
        self.cambiar(|lista| lista.push(nueva))?;
        Ok(sesion)
    }

    /// Copia la configuracion en una sesion nueva, situada justo debajo.
    pub fn duplicar(&mut self, id: &str, sufijo: &str) -> Result<Sesion, Falla> {
        let sufijo = format!(" ({sufijo})");
        let original = self.buscar(id)?;
        let libre = 60usize.saturating_sub(sufijo.chars().count());
        let base: String = original.nombre.chars().take(libre).collect();
        let copia = Sesion {
            id: uuid::Uuid::new_v4().simple().to_string(),
            nombre: base + &sufijo,
            temporal: false,
            creada: ahora(),
            ultimo_uso: None,
            ..original.clone()
        };
        let nueva = copia.clone();
        self.cambiar(|lista| {
            let i = lista
                .iter()
                .position(|s| s.id == id)
                .map_or(lista.len(), |i| i + 1);
            lista.insert(i, nueva);
        })?;
        Ok(copia)
    }

    pub fn editar(&mut self, id: &str, datos: DatosSesion) -> Result<Sesion, Falla> {
        let datos = validar(datos)?;
        self.modificar(id, |s| {
            s.nombre = datos.nombre;
            s.color = datos.color;
            s.navegador = datos.navegador;
            s.url_inicial = datos.url_inicial;
        })
    }

    /// Convierte una sesion temporal en una guardada.
    pub fn conservar(&mut self, id: &str, datos: DatosSesion) -> Result<Sesion, Falla> {
        let datos = validar(datos)?;
        self.modificar(id, |s| {
            s.nombre = datos.nombre;
            s.color = datos.color;
            s.url_inicial = datos.url_inicial;
            s.temporal = false;
        })
    }

    pub fn marcar_uso(&mut self, id: &str) -> Result<Sesion, Falla> {
        self.modificar(id, |s| s.ultimo_uso = Some(ahora()))
    }

    pub fn quitar(&mut self, id: &str) -> Result<(), Falla> {
        self.buscar(id)?;
        self.cambiar(|lista| lista.retain(|s| s.id != id))
    }

    fn modificar(&mut self, id: &str, cambio: impl FnOnce(&mut Sesion)) -> Result<Sesion, Falla> {
        let mut sesion = self.buscar(id)?.clone();
        cambio(&mut sesion);
        let nueva = sesion.clone();
        self.cambiar(|lista| {
            if let Some(s) = lista.iter_mut().find(|s| s.id == id) {
                *s = nueva;
            }
        })?;
        Ok(sesion)
    }

    /// Aplica un cambio solo si se pudo escribir en disco.
    fn cambiar(&mut self, cambio: impl FnOnce(&mut Vec<Sesion>)) -> Result<(), Falla> {
        let mut lista = self.sesiones.clone();
        cambio(&mut lista);
        self.escribir(&lista)
            .map_err(|e| falla("lista_guardar", e))?;
        self.sesiones = lista;
        Ok(())
    }

    fn escribir(&self, lista: &[Sesion]) -> std::io::Result<()> {
        let json = serde_json::to_vec_pretty(&Archivo {
            version: VERSION,
            sesiones: lista.to_vec(),
        })?;
        let provisional = self.ruta.with_extension("json.tmp");
        let mut archivo = File::create(&provisional)?;
        archivo.write_all(&json)?;
        archivo.sync_all()?;
        drop(archivo);
        if self.ruta.exists() {
            fs::copy(&self.ruta, self.ruta.with_extension("json.bak"))?;
        }
        fs::rename(&provisional, &self.ruta)
    }
}

enum Lectura {
    Danado,
    Fatal(Falla),
}

fn leer(ruta: &Path) -> Result<Option<Vec<Sesion>>, Lectura> {
    #[derive(Deserialize)]
    struct Cabecera {
        version: u32,
    }
    let bytes = match fs::read(ruta) {
        Ok(b) => b,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(Lectura::Fatal(falla("lista_leer", e))),
    };
    let cabecera: Cabecera = serde_json::from_slice(&bytes).map_err(|_| Lectura::Danado)?;
    if cabecera.version > VERSION {
        return Err(Lectura::Fatal("lista_nueva".into()));
    }
    let archivo: Archivo = serde_json::from_slice(&bytes).map_err(|_| Lectura::Danado)?;
    Ok(Some(archivo.sesiones))
}

fn validar(datos: DatosSesion) -> Result<DatosSesion, Falla> {
    let nombre = datos.nombre.trim().to_string();
    if nombre.is_empty() {
        return Err("nombre_vacio".into());
    }
    if nombre.chars().count() > 60 || nombre.chars().any(char::is_control) {
        return Err("nombre_largo".into());
    }
    let hex = datos.color.strip_prefix('#').unwrap_or("");
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("color".into());
    }
    let url_inicial = match datos.url_inicial.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(texto) => Some(validar_url(texto)?),
    };
    Ok(DatosSesion {
        nombre,
        color: datos.color.to_ascii_lowercase(),
        url_inicial,
        ..datos
    })
}

/// Acepta solo http y https. Si falta el esquema, supone https.
pub fn validar_url(texto: &str) -> Result<String, Falla> {
    let completa = if texto.contains("://") {
        texto.to_string()
    } else {
        format!("https://{texto}")
    };
    match Url::parse(&completa) {
        Ok(url) if matches!(url.scheme(), "http" | "https") && url.has_host() => Ok(url.into()),
        _ => Err("url".into()),
    }
}

fn ahora() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn datos(nombre: &str) -> DatosSesion {
        DatosSesion {
            nombre: nombre.into(),
            color: "#3E63DD".into(),
            navegador: Navegador::Chrome,
            url_inicial: Some("example.com".into()),
        }
    }

    #[test]
    fn crea_edita_quita_y_persiste() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        let uno = a.crear(datos("  Niñez 🎈 "), false).unwrap();
        let dos = a.crear(datos("Dos"), false).unwrap();
        assert_eq!(uno.nombre, "Niñez 🎈");
        assert_eq!(uno.color, "#3e63dd");
        assert_eq!(uno.url_inicial.as_deref(), Some("https://example.com/"));
        a.editar(&dos.id, datos("Trabajo")).unwrap();
        a.marcar_uso(&dos.id).unwrap();
        a.quitar(&uno.id).unwrap();
        assert!(a.quitar(&uno.id).is_err());

        let b = Almacen::cargar(dir.path()).unwrap();
        assert_eq!(b.sesiones(), a.sesiones());
        assert_eq!(b.sesiones().len(), 1);
        assert_eq!(b.sesiones()[0].nombre, "Trabajo");
        assert!(b.sesiones()[0].ultimo_uso.is_some());
    }

    #[test]
    fn duplica_solo_la_configuracion() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        let uno = a.crear(datos(&"ñ".repeat(60)), false).unwrap();
        a.crear(datos("Dos"), false).unwrap();
        a.marcar_uso(&uno.id).unwrap();
        let copia = a.duplicar(&uno.id, "copia").unwrap();
        assert_ne!(copia.id, uno.id);
        assert!(copia.ultimo_uso.is_none());
        assert_eq!(copia.nombre.chars().count(), 60);
        assert_eq!(
            (&copia.color, &copia.url_inicial),
            (&uno.color, &uno.url_inicial)
        );
        assert_eq!(a.sesiones()[1], copia);
    }

    #[test]
    fn recupera_la_copia_si_el_archivo_esta_danado() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        a.crear(datos("Uno"), false).unwrap();
        a.crear(datos("Dos"), false).unwrap();
        fs::write(dir.path().join("sessions.json"), "{ \"version\": 1, \"ses").unwrap();

        let mut b = Almacen::cargar(dir.path()).unwrap();
        assert_eq!(b.sesiones().len(), 1, "la copia es la version anterior");
        assert!(dir.path().join("sessions.danado.json").exists());
        b.crear(datos("Tres"), false).unwrap();
        assert_eq!(Almacen::cargar(dir.path()).unwrap().sesiones().len(), 2);
    }

    #[test]
    fn recupera_la_copia_si_falta_el_archivo() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        a.crear(datos("Uno"), false).unwrap();
        a.crear(datos("Dos"), false).unwrap();
        fs::remove_file(dir.path().join("sessions.json")).unwrap();
        assert_eq!(Almacen::cargar(dir.path()).unwrap().sesiones().len(), 1);
    }

    #[test]
    fn no_sobrescribe_una_lista_irrecuperable_ni_mas_nueva() {
        for contenido in ["basura", "{\"version\": 99, \"otra\": true}"] {
            let dir = tempfile::tempdir().unwrap();
            let ruta = dir.path().join("sessions.json");
            fs::write(&ruta, contenido).unwrap();
            assert!(Almacen::cargar(dir.path()).is_err());
            assert_eq!(fs::read_to_string(&ruta).unwrap(), contenido);
        }
    }

    #[test]
    fn si_no_se_puede_escribir_no_se_pierde_nada() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        let uno = a.crear(datos("Uno"), false).unwrap();
        let antes = fs::read(dir.path().join("sessions.json")).unwrap();
        // Impide crear el archivo provisional, como haria un disco lleno.
        fs::create_dir(dir.path().join("sessions.json.tmp")).unwrap();
        for e in [
            a.crear(datos("Dos"), false).unwrap_err(),
            a.editar(&uno.id, datos("Otro")).unwrap_err(),
            a.quitar(&uno.id).unwrap_err(),
        ] {
            assert_eq!(e.codigo, "lista_guardar");
        }
        assert_eq!(a.sesiones(), [uno]);
        assert_eq!(fs::read(dir.path().join("sessions.json")).unwrap(), antes);
    }

    #[test]
    fn rechaza_datos_invalidos() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        assert!(a.crear(datos("   "), false).is_err());
        assert!(a.crear(datos("a\nb"), false).is_err());
        assert!(a.crear(datos(&"x".repeat(61)), false).is_err());
        assert!(a
            .crear(
                DatosSesion {
                    color: "red".into(),
                    ..datos("x")
                },
                false
            )
            .is_err());
        assert!(a.sesiones().is_empty());
    }

    #[test]
    fn solo_acepta_direcciones_web() {
        for mala in [
            "file:///C:/x",
            "javascript:alert(1)",
            "chrome://settings",
            "--proxy-server=x y",
            "http://",
        ] {
            assert!(validar_url(mala).is_err(), "{mala}");
        }
        for buena in [
            "http://localhost:3000/a",
            "https://ñandú.cl",
            "mail.google.com",
        ] {
            assert!(validar_url(buena).unwrap().starts_with("http"), "{buena}");
        }
    }
}
