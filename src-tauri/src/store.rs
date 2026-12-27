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

/// Las sesiones guardadas se reparten en 10 grupos de hasta 10: como mucho hay 100.
pub const GRUPOS: u8 = 10;
pub const POR_GRUPO: usize = 10;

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
    /// Del 1 al 10. Las temporales no tienen grupo y llevan un 0.
    #[serde(default)]
    pub grupo: u8,
    /// Texto libre del usuario, por ejemplo que cuenta tiene.
    #[serde(default)]
    pub nota: String,
}

/// Lo que el usuario puede escribir al crear o editar una sesion.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct DatosSesion {
    pub nombre: String,
    pub color: String,
    pub navegador: Navegador,
    pub url_inicial: Option<String>,
    /// Sin indicar: el actual o, si es nueva, el primero con sitio.
    #[serde(default)]
    pub grupo: Option<u8>,
    #[serde(default)]
    pub nota: String,
}

/// Configuracion guardada para crear sesiones iguales. No lleva cuentas ni datos.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Plantilla {
    pub nombre: String,
    pub color: String,
    pub navegador: Navegador,
    pub url_inicial: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct Archivo {
    version: u32,
    /// Nombres puestos por el usuario; vacio si el grupo conserva el suyo.
    #[serde(default)]
    grupos: Vec<String>,
    #[serde(default)]
    plantillas: Vec<Plantilla>,
    /// El orden de la lista es el orden en que se muestran.
    sesiones: Vec<Sesion>,
}

pub struct Almacen {
    ruta: PathBuf,
    grupos: Vec<String>,
    plantillas: Vec<Plantilla>,
    sesiones: Vec<Sesion>,
}

impl Almacen {
    /// Lee la lista. Si el archivo esta danado, lo aparta y recupera la copia `.bak`.
    pub fn cargar(base: &Path) -> Result<Self, Falla> {
        fs::create_dir_all(base).map_err(|e| falla("carpeta_datos", e))?;
        let ruta = base.join("sessions.json");
        let copia = ruta.with_extension("json.bak");
        let archivo = match leer(&ruta) {
            Ok(Some(archivo)) => archivo,
            Err(Lectura::Fatal(e)) => return Err(e),
            principal => match leer(&copia) {
                Ok(Some(archivo)) => {
                    if principal.is_err() {
                        fs::rename(&ruta, base.join("sessions.danado.json"))
                            .map_err(|e| falla("lista_guardar", e))?;
                    }
                    fs::copy(&copia, &ruta).map_err(|e| falla("lista_guardar", e))?;
                    archivo
                }
                Ok(None) if principal.is_ok() => Archivo::default(),
                // No se sobrescribe nada: el usuario aun podria rescatar el archivo.
                _ => return Err("lista_danada".into()),
            },
        };
        let mut sesiones = archivo.sesiones;
        // Las listas anteriores a los grupos no lo indican.
        for i in 0..sesiones.len() {
            if !sesiones[i].temporal && !(1..=GRUPOS).contains(&sesiones[i].grupo) {
                sesiones[i].grupo = 0;
                sesiones[i].grupo = libres(&sesiones).first().copied().unwrap_or(0);
            }
        }
        let mut grupos = archivo.grupos;
        grupos.resize(GRUPOS.into(), String::new());
        Ok(Self {
            ruta,
            grupos,
            plantillas: archivo.plantillas,
            sesiones,
        })
    }

    pub fn plantillas(&self) -> &[Plantilla] {
        &self.plantillas
    }

    /// Guarda una plantilla, por orden alfabetico. Sustituye a la que tenga el mismo nombre.
    pub fn guardar_plantilla(&mut self, datos: DatosSesion) -> Result<(), Falla> {
        let datos = validar(datos)?;
        let clave = |p: &Plantilla| p.nombre.to_lowercase();
        let nueva = Plantilla {
            nombre: datos.nombre,
            color: datos.color,
            navegador: datos.navegador,
            url_inicial: datos.url_inicial,
        };
        let mut lista = self.plantillas.clone();
        lista.retain(|p| clave(p) != clave(&nueva));
        lista.push(nueva);
        lista.sort_by_key(clave);
        self.cambiar_plantillas(lista)
    }

    pub fn quitar_plantilla(&mut self, nombre: &str) -> Result<(), Falla> {
        let mut lista = self.plantillas.clone();
        lista.retain(|p| p.nombre != nombre);
        self.cambiar_plantillas(lista)
    }

    fn cambiar_plantillas(&mut self, lista: Vec<Plantilla>) -> Result<(), Falla> {
        self.escribir(&self.grupos, &lista, &self.sesiones)
            .map_err(|e| falla("lista_guardar", e))?;
        self.plantillas = lista;
        Ok(())
    }

    pub fn grupos(&self) -> &[String] {
        &self.grupos
    }

    /// Un nombre vacio devuelve al grupo el suyo («Grupo 1»).
    pub fn nombrar_grupo(&mut self, grupo: u8, nombre: &str) -> Result<(), Falla> {
        if !(1..=GRUPOS).contains(&grupo) {
            return Err("no_existe".into());
        }
        let nombre = nombre.trim();
        if nombre.chars().count() > 60 || nombre.chars().any(char::is_control) {
            return Err("nombre_largo".into());
        }
        let mut grupos = self.grupos.clone();
        grupos[usize::from(grupo) - 1] = nombre.into();
        self.escribir(&grupos, &self.plantillas, &self.sesiones)
            .map_err(|e| falla("lista_guardar", e))?;
        self.grupos = grupos;
        Ok(())
    }

    /// Comprueba que cabe una sesion mas en el grupo pedido, o elige uno con sitio.
    fn sitio(&self, pedido: Option<u8>) -> Result<u8, Falla> {
        let libres = libres(&self.sesiones);
        match pedido {
            _ if libres.is_empty() => Err(falla("lleno", 0)),
            None => Ok(libres[0]),
            Some(g) if libres.contains(&g) => Ok(g),
            Some(_) => Err("grupo_lleno".into()),
        }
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
        let grupo = if temporal {
            0
        } else {
            self.sitio(datos.grupo)?
        };
        let sesion = nueva(datos, temporal, grupo);
        let copia = sesion.clone();
        self.cambiar(|lista| lista.push(copia))?;
        Ok(sesion)
    }

    /// Crea varias iguales, numeradas a partir de `datos.nombre`. Ocupa primero grupos
    /// vacios, para que cada tanda quede junta, y despues los huecos de los demas.
    /// Cada grupo recibe uno de los `colores`. O caben todas o no se crea ninguna.
    pub fn crear_varias(
        &mut self,
        cantidad: usize,
        datos: DatosSesion,
        colores: &[String],
    ) -> Result<Vec<Sesion>, Falla> {
        let libres = libres(&self.sesiones);
        if cantidad == 0 || cantidad > libres.len() {
            return Err(falla("lleno", libres.len()));
        }
        let vacio = |g: &u8| !self.sesiones.iter().any(|s| s.grupo == *g);
        let (mut sitios, huecos): (Vec<u8>, Vec<u8>) = libres.into_iter().partition(vacio);
        sitios.extend(huecos);
        let nombres = (1..)
            .map(|n| format!("{} {n}", datos.nombre.trim()))
            .filter(|n| !self.sesiones.iter().any(|s| s.nombre == *n));
        let nuevas = sitios
            .into_iter()
            .zip(nombres)
            .take(cantidad)
            .map(|(grupo, nombre)| {
                let mut datos = DatosSesion {
                    nombre,
                    ..datos.clone()
                };
                if let Some(color) = colores.iter().cycle().nth(usize::from(grupo) - 1) {
                    datos.color.clone_from(color);
                }
                let datos = validar(datos)?;
                Ok(nueva(datos, false, grupo))
            })
            .collect::<Result<Vec<_>, Falla>>()?;
        let copia = nuevas.clone();
        self.cambiar(|lista| lista.extend(copia))?;
        Ok(nuevas)
    }

    /// Copia la configuracion en una sesion nueva, situada justo debajo.
    pub fn duplicar(&mut self, id: &str, sufijo: &str) -> Result<Sesion, Falla> {
        let sufijo = format!(" ({sufijo})");
        let original = self.buscar(id)?;
        let libre = 60usize.saturating_sub(sufijo.chars().count());
        let base: String = original.nombre.chars().take(libre).collect();
        let grupo = self
            .sitio(Some(original.grupo))
            .or_else(|_| self.sitio(None))?;
        let copia = Sesion {
            id: uuid::Uuid::new_v4().simple().to_string(),
            nombre: base + &sufijo,
            temporal: false,
            creada: ahora(),
            ultimo_uso: None,
            grupo,
            // La copia no tiene la cuenta del original.
            nota: String::new(),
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
        let actual = self.buscar(id)?.grupo;
        let grupo = match datos.grupo {
            Some(g) if g != actual => self.sitio(Some(g))?,
            _ => actual,
        };
        self.modificar(id, |s| {
            s.grupo = grupo;
            s.nombre = datos.nombre;
            s.color = datos.color;
            s.navegador = datos.navegador;
            s.url_inicial = datos.url_inicial;
            s.nota = datos.nota;
        })
    }

    /// Convierte una sesion temporal en una guardada.
    pub fn conservar(&mut self, id: &str, datos: DatosSesion) -> Result<Sesion, Falla> {
        let datos = validar(datos)?;
        let grupo = self.sitio(datos.grupo)?;
        self.modificar(id, |s| {
            s.grupo = grupo;
            s.nombre = datos.nombre;
            s.color = datos.color;
            s.url_inicial = datos.url_inicial;
            s.nota = datos.nota;
            s.temporal = false;
        })
    }

    /// Coloca una sesion delante de `antes` o, sin el, al final de su nuevo grupo.
    pub fn mover(&mut self, id: &str, grupo: u8, antes: Option<&str>) -> Result<(), Falla> {
        let mut sesion = self.buscar(id)?.clone();
        if sesion.temporal || antes.is_some_and(|a| self.buscar(a).is_err()) {
            return Err("no_existe".into());
        }
        if antes == Some(id) {
            return Ok(());
        }
        if grupo != sesion.grupo {
            sesion.grupo = self.sitio(Some(grupo))?;
        }
        self.cambiar(|lista| {
            lista.retain(|s| s.id != sesion.id);
            let i = antes
                .and_then(|a| lista.iter().position(|s| s.id == a))
                .unwrap_or(lista.len());
            lista.insert(i, sesion);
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
        self.escribir(&self.grupos, &self.plantillas, &lista)
            .map_err(|e| falla("lista_guardar", e))?;
        self.sesiones = lista;
        Ok(())
    }

    fn escribir(
        &self,
        grupos: &[String],
        plantillas: &[Plantilla],
        lista: &[Sesion],
    ) -> std::io::Result<()> {
        let json = serde_json::to_vec_pretty(&Archivo {
            version: VERSION,
            grupos: grupos.to_vec(),
            plantillas: plantillas.to_vec(),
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

fn nueva(datos: DatosSesion, temporal: bool, grupo: u8) -> Sesion {
    Sesion {
        id: uuid::Uuid::new_v4().simple().to_string(),
        nombre: datos.nombre,
        color: datos.color,
        navegador: datos.navegador,
        url_inicial: datos.url_inicial,
        temporal,
        creada: ahora(),
        ultimo_uso: None,
        grupo,
        nota: datos.nota,
    }
}

/// Sitios libres: el numero de cada grupo, repetido tantas veces como sesiones le caben.
fn libres(sesiones: &[Sesion]) -> Vec<u8> {
    (1..=GRUPOS)
        .flat_map(|g| {
            let usados = sesiones.iter().filter(|s| s.grupo == g).count();
            std::iter::repeat_n(g, POR_GRUPO.saturating_sub(usados))
        })
        .collect()
}

enum Lectura {
    Danado,
    Fatal(Falla),
}

fn leer(ruta: &Path) -> Result<Option<Archivo>, Lectura> {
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
    Ok(Some(archivo))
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
    let nota = datos.nota.trim().to_string();
    if nota.chars().count() > 120 || nota.chars().any(char::is_control) {
        return Err("nota_larga".into());
    }
    let url_inicial = match datos.url_inicial.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(texto) => Some(validar_url(texto)?),
    };
    Ok(DatosSesion {
        nombre,
        color: datos.color.to_ascii_lowercase(),
        url_inicial,
        nota,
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
            ..DatosSesion::default()
        }
    }

    #[test]
    fn reparte_en_diez_grupos_de_diez() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        let en = |a: &Almacen, g| a.sesiones().iter().filter(|s| s.grupo == g).count();
        let suelta = a.crear(datos("Lote 2"), false).unwrap();
        assert_eq!(suelta.grupo, 1);
        // Una tanda va a grupos vacios y se salta los nombres ya usados.
        let lote = {
            let colores = ["#111111".to_string(), "#222222".to_string()];
            a.crear_varias(15, datos(" Lote "), &colores).unwrap()
        };
        assert_eq!((&*lote[0].color, &*lote[14].color), ("#222222", "#111111"));
        assert_eq!((en(&a, 1), en(&a, 2), en(&a, 3)), (1, 10, 5));
        assert_eq!((&*lote[0].nombre, &*lote[1].nombre), ("Lote 1", "Lote 3"));

        let a_grupo = |g| DatosSesion {
            grupo: Some(g),
            ..datos("x")
        };
        assert_eq!(
            a.crear(a_grupo(2), false).unwrap_err().codigo,
            "grupo_lleno"
        );
        assert_eq!(
            a.editar(&suelta.id, a_grupo(2)).unwrap_err().codigo,
            "grupo_lleno"
        );
        assert_eq!(
            a.editar(&lote[0].id, a_grupo(2)).unwrap().grupo,
            2,
            "ya estaba ahi"
        );
        assert_eq!(a.editar(&suelta.id, a_grupo(3)).unwrap().grupo, 3);
        assert!(a.crear(a_grupo(11), false).is_err() && a.crear(a_grupo(0), false).is_err());
        // Duplicar en un grupo lleno usa otro.
        assert_eq!(a.duplicar(&lote[0].id, "copia").unwrap().grupo, 1);

        let e = a.crear_varias(84, datos("Lote"), &[]).unwrap_err();
        assert_eq!((e.codigo, &*e.detalle), ("lleno", "83"));
        a.crear_varias(83, datos("Lote"), &[]).unwrap();
        assert!((1..=GRUPOS).all(|g| en(&a, g) == POR_GRUPO));
        assert_eq!(
            a.crear(datos("una mas"), false).unwrap_err().codigo,
            "lleno"
        );
        // Las temporales no ocupan sitio, pero para conservarlas hace falta uno.
        let t = a.crear(datos("t"), true).unwrap();
        assert_eq!(a.conservar(&t.id, datos("t")).unwrap_err().codigo, "lleno");
        a.quitar(&suelta.id).unwrap();
        assert_eq!(a.conservar(&t.id, datos("t")).unwrap().grupo, 3);

        a.nombrar_grupo(3, " Clientes ").unwrap();
        assert!(a.nombrar_grupo(11, "x").is_err());
        let b = Almacen::cargar(dir.path()).unwrap();
        assert_eq!(b.grupos()[2], "Clientes");
        assert_eq!(b.sesiones(), a.sesiones());
    }

    #[test]
    fn mueve_dentro_de_un_grupo_y_a_otro() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        let ids: Vec<_> = ["a", "b", "c"]
            .map(|n| a.crear(datos(n), false).unwrap().id)
            .into();
        let orden = |a: &Almacen| {
            let una = |s: &Sesion| format!("{}{}", s.nombre, s.grupo);
            a.sesiones().iter().map(una).collect::<Vec<_>>().join(" ")
        };
        a.mover(&ids[2], 1, Some(&ids[0])).unwrap();
        assert_eq!(orden(&a), "c1 a1 b1");
        a.mover(&ids[2], 1, Some(&ids[2])).unwrap();
        a.mover(&ids[0], 1, None).unwrap();
        assert_eq!(orden(&a), "c1 b1 a1");
        a.mover(&ids[1], 4, None).unwrap();
        assert_eq!(orden(&a), "c1 a1 b4");
        assert_eq!(orden(&Almacen::cargar(dir.path()).unwrap()), "c1 a1 b4");
        a.crear_varias(10, datos("Lote"), &[]).unwrap();
        assert_eq!(a.mover(&ids[0], 2, None).unwrap_err().codigo, "grupo_lleno");
        assert!(a.mover(&ids[0], 1, Some("otra")).is_err());
        let t = a.crear(datos("t"), true).unwrap();
        assert!(a.mover(&t.id, 1, None).is_err());
    }

    #[test]
    fn guarda_la_nota() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        let con = |nota: &str| DatosSesion {
            nota: nota.into(),
            ..datos("x")
        };
        let s = a.crear(con(" ventas "), false).unwrap();
        assert_eq!(s.nota, "ventas");
        assert_eq!(a.duplicar(&s.id, "copia").unwrap().nota, "");
        assert_eq!(a.editar(&s.id, con("otra")).unwrap().nota, "otra");
        let larga = a.editar(&s.id, con(&"x".repeat(121))).unwrap_err();
        assert_eq!(larga.codigo, "nota_larga");
        assert_eq!(
            Almacen::cargar(dir.path()).unwrap().sesiones(),
            a.sesiones()
        );
    }

    #[test]
    fn guarda_sustituye_y_quita_plantillas() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = Almacen::cargar(dir.path()).unwrap();
        a.guardar_plantilla(datos("Tienda")).unwrap();
        a.guardar_plantilla(datos(" Correo ")).unwrap();
        let otra = DatosSesion {
            url_inicial: None,
            ..datos("TIENDA")
        };
        a.guardar_plantilla(otra).unwrap();
        assert!(a.guardar_plantilla(datos(" ")).is_err());
        // Los demas cambios no las pierden.
        a.crear(datos("Uno"), false).unwrap();
        a.nombrar_grupo(1, "Clientes").unwrap();
        let mut b = Almacen::cargar(dir.path()).unwrap();
        let ver = |a: &Almacen| {
            let una = |p: &Plantilla| (p.nombre.clone(), p.url_inicial.is_some());
            a.plantillas().iter().map(una).collect::<Vec<_>>()
        };
        assert_eq!(ver(&b), [("Correo".into(), true), ("TIENDA".into(), false)]);
        b.quitar_plantilla("Correo").unwrap();
        let c = Almacen::cargar(dir.path()).unwrap();
        assert_eq!(ver(&c), [("TIENDA".into(), false)]);
        assert_eq!((c.sesiones().len(), &*c.grupos()[0]), (1, "Clientes"));
    }

    #[test]
    fn asigna_grupo_a_las_listas_anteriores() {
        let dir = tempfile::tempdir().unwrap();
        let una = |i| {
            format!(
                r##"{{"id":"{i}","nombre":"n","color":"#000000","navegador":"edge","url_inicial":null,"temporal":{},"creada":1,"ultimo_uso":null}}"##,
                i == 3
            )
        };
        let todas = (0..12).map(una).collect::<Vec<_>>().join(",");
        let texto = format!(r#"{{"version":1,"sesiones":[{todas}]}}"#);
        fs::write(dir.path().join("sessions.json"), texto).unwrap();
        let a = Almacen::cargar(dir.path()).unwrap();
        let grupos: Vec<_> = a.sesiones().iter().map(|s| s.grupo).collect();
        assert_eq!(grupos, [1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 2]);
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
