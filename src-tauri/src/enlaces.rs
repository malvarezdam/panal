//! Enlaces pulsados en otros programas. Windows arranca la app con la direccion como
//! argumento, y el usuario elige en que sesion se abre: nunca se abre ninguna sola.

use crate::error::{falla, Falla};
use crate::store::validar_url;
use serde::Serialize;
use std::io::{self, ErrorKind};
use std::process::Command;
use std::sync::Mutex;
use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

/// La version de desarrollo se registra aparte de la de uso.
/// Estos nombres tambien estan en `instalador.nsh`.
const NOMBRE: &str = if cfg!(debug_assertions) {
    "MultiSesion-Net-dev"
} else {
    "MultiSesion-Net"
};
const TIPO: &str = if cfg!(debug_assertions) {
    "MultiSesionNet.Enlace.dev"
} else {
    "MultiSesionNet.Enlace"
};
const REGISTRADAS: &str = r"Software\RegisteredApplications";
const ELEGIDO: &str =
    r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice";

/// Enlace que espera a que la interfaz lo recoja.
#[derive(Default)]
pub struct Pendiente(Mutex<Option<String>>);

impl Pendiente {
    /// Guarda el enlace que traigan los argumentos. Devuelve si habia alguno.
    pub fn recibir(&self, args: impl IntoIterator<Item = String>) -> bool {
        let enlace = args.into_iter().find_map(|a| leer(&a));
        let hay = enlace.is_some();
        if hay {
            *self.0.lock().unwrap_or_else(|e| e.into_inner()) = enlace;
        }
        hay
    }

    pub fn tomar(&self) -> Option<String> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).take()
    }
}

/// Solo paginas web completas: cualquier programa puede pasar argumentos a la app.
fn leer(argumento: &str) -> Option<String> {
    let minusculas = argumento.to_ascii_lowercase();
    let web = minusculas.starts_with("http://") || minusculas.starts_with("https://");
    web.then(|| validar_url(argumento).ok()).flatten()
}

#[derive(Serialize)]
pub struct Estado {
    /// Windows ofrece la app como navegador.
    registrada: bool,
    /// El usuario la eligio para abrir los enlaces.
    predeterminada: bool,
}

pub fn estado() -> Estado {
    let usuario = RegKey::predef(HKEY_CURRENT_USER);
    let texto = |clave: &str, valor: &str| {
        usuario
            .open_subkey(clave)
            .and_then(|k| k.get_value::<String, _>(valor))
    };
    Estado {
        registrada: texto(REGISTRADAS, NOMBRE).is_ok(),
        predeterminada: texto(ELEGIDO, "ProgId").is_ok_and(|t| t == TIPO),
    }
}

/// Ofrece la app a Windows como navegador, o deja de hacerlo.
pub fn registrar(activo: bool) -> Result<(), Falla> {
    // Sin registro, los enlaces no se abririan en ninguna parte.
    if !activo && estado().predeterminada {
        return Err("enlaces_en_uso".into());
    }
    let hecho = if activo { escribir() } else { borrar() };
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED as _,
            SHCNF_IDLIST as _,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    hecho.map_err(|e| falla("enlaces", e))
}

/// Si el programa se movio de carpeta, los enlaces deben abrir el de ahora.
pub fn corregir() {
    if estado().registrada {
        if let Err(e) = escribir() {
            eprintln!("No se pudo corregir el registro de enlaces: {e}");
        }
    }
}

fn cliente() -> String {
    format!(r"Software\Clients\StartMenuInternet\{NOMBRE}")
}

fn escribir() -> io::Result<()> {
    let exe = std::env::current_exe()?;
    let (icono, abrir) = (
        format!("{},0", exe.display()),
        format!("\"{}\"", exe.display()),
    );
    let tipo = format!(r"Software\Classes\{TIPO}");
    let capacidades = format!(r"{}\Capabilities", cliente());
    let usuario = RegKey::predef(HKEY_CURRENT_USER);
    let poner = |clave: &str, valor: &str, dato: &str| {
        usuario.create_subkey(clave)?.0.set_value(valor, &dato)
    };
    poner(&tipo, "", NOMBRE)?;
    poner(&tipo, "URL Protocol", "")?;
    poner(&format!(r"{tipo}\DefaultIcon"), "", &icono)?;
    poner(
        &format!(r"{tipo}\shell\open\command"),
        "",
        &format!("{abrir} \"%1\""),
    )?;
    poner(&cliente(), "", NOMBRE)?;
    poner(&format!(r"{}\DefaultIcon", cliente()), "", &icono)?;
    poner(&format!(r"{}\shell\open\command", cliente()), "", &abrir)?;
    poner(&capacidades, "ApplicationName", NOMBRE)?;
    poner(&capacidades, "ApplicationDescription", NOMBRE)?;
    poner(&capacidades, "ApplicationIcon", &icono)?;
    for protocolo in ["http", "https"] {
        poner(&format!(r"{capacidades}\URLAssociations"), protocolo, TIPO)?;
    }
    // Va lo ultimo: es lo que hace visible la app.
    poner(REGISTRADAS, NOMBRE, &capacidades)
}

fn borrar() -> io::Result<()> {
    let usuario = RegKey::predef(HKEY_CURRENT_USER);
    let si_existe = |r: io::Result<()>| match r {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    };
    si_existe(
        usuario
            .create_subkey(REGISTRADAS)
            .and_then(|(k, _)| k.delete_value(NOMBRE)),
    )?;
    si_existe(usuario.delete_subkey_all(cliente()))?;
    si_existe(usuario.delete_subkey_all(format!(r"Software\Classes\{TIPO}")))
}

/// Windows no deja que una app se elija a si misma: solo se puede abrir su pagina.
pub fn abrir_ajustes_de_windows() -> Result<(), Falla> {
    Command::new("explorer.exe")
        .arg(format!(
            "ms-settings:defaultapps?registeredAppUser={NOMBRE}"
        ))
        .spawn()
        .map(drop)
        .map_err(|e| falla("enlaces", e))
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn solo_recibe_paginas_web() {
        let p = Pendiente::default();
        let args = |l: &[&str]| l.iter().map(ToString::to_string).collect::<Vec<_>>();
        for malo in [
            "--oculta",
            "example.com",
            "file:///C:/x",
            "javascript:alert(1)",
            "http://",
            "--x=https://a.cl",
        ] {
            assert!(!p.recibir(args(&["app.exe", malo])), "{malo}");
        }
        assert_eq!(p.tomar(), None);
        assert!(p.recibir(args(&["app.exe", "HTTPS://a.cl/b?c=1&d=\"x\" --e"])));
        let enlace = p.tomar().unwrap();
        assert!(enlace.starts_with("https://a.cl/b?c=1&d="));
        assert!(!enlace.contains([' ', '"']), "{enlace}");
        assert_eq!(p.tomar(), None, "solo se entrega una vez");
    }
}
