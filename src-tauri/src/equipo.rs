//! Memoria y procesador disponibles, para no bloquear el equipo al abrir muchas sesiones.

use crate::error::{falla, Falla};
use serde::Serialize;
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::FILETIME;
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows_sys::Win32::System::Threading::GetSystemTimes;

const GB: u64 = 1 << 30;
/// Por debajo de esto Windows empieza a ir a tirones o a cerrar programas.
const RAM_MINIMA: u64 = GB;
const RESERVA_MINIMA: u64 = 2 * GB;
/// Por debajo de esto conviene comprimir la memoria de las sesiones que no se usan.
const RAM_JUSTA: u64 = 2 * GB;
/// Tiempo que se da a Windows para recuperar memoria antes de rendirse.
const ESPERA_MEMORIA: Duration = Duration::from_secs(12);
const ESPERA_PROCESADOR: Duration = Duration::from_secs(15);

/// En bytes.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Memoria {
    pub total: u64,
    pub libre: u64,
    /// Lo que Windows aun puede prometer a los programas, contando el archivo de paginacion.
    pub reserva: u64,
}

impl Memoria {
    fn basta(&self) -> bool {
        self.libre >= RAM_MINIMA && self.reserva >= RESERVA_MINIMA
    }
}

pub fn memoria() -> Memoria {
    let mut m = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut m) };
    Memoria {
        total: m.ullTotalPhys,
        libre: m.ullAvailPhys,
        reserva: m.ullAvailPageFile,
    }
}

/// Espera a que haya memoria y el procesador se desahogue. Falla solo si falta memoria.
/// `aliviar` se llama si queda poca, para que las sesiones abiertas cedan la que no usan.
pub fn esperar_recursos(aliviar: impl FnOnce()) -> Result<(), Falla> {
    let inicio = Instant::now();
    while inicio.elapsed() < ESPERA_PROCESADOR && ocupacion(Duration::from_millis(250)) > 0.85 {}
    if memoria().libre < RAM_JUSTA {
        aliviar();
    }
    let inicio = Instant::now();
    loop {
        let m = memoria();
        if m.basta() {
            return Ok(());
        }
        if inicio.elapsed() >= ESPERA_MEMORIA {
            let libre = m.libre.min(m.reserva) as f64 / GB as f64;
            return Err(falla("memoria", format!("{libre:.1} GB")));
        }
        sleep(Duration::from_millis(500));
    }
}

/// Parte del procesador en uso durante un intervalo, de 0 a 1.
fn ocupacion(durante: Duration) -> f64 {
    let (parado, total) = tiempos();
    sleep(durante);
    let (parado2, total2) = tiempos();
    let total = total2.saturating_sub(total).max(1);
    1.0 - parado2.saturating_sub(parado) as f64 / total as f64
}

/// Tiempo parado y tiempo total de todos los nucleos.
fn tiempos() -> (u64, u64) {
    let [mut parado, mut nucleo, mut usuario] = [FILETIME::default(); 3];
    // El tiempo del nucleo ya incluye el tiempo parado.
    unsafe { GetSystemTimes(&mut parado, &mut nucleo, &mut usuario) };
    let n = |f: FILETIME| u64::from(f.dwHighDateTime) << 32 | u64::from(f.dwLowDateTime);
    (n(parado), n(nucleo) + n(usuario))
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn lee_la_memoria_y_el_procesador() {
        let m = memoria();
        assert!(m.total > GB && m.libre < m.total && m.reserva > 0);
        let uso = ocupacion(Duration::from_millis(200));
        assert!((0.0..=1.0).contains(&uso), "{uso}");
        let justa = |libre, reserva| {
            Memoria {
                total: 0,
                libre,
                reserva,
            }
            .basta()
        };
        assert!(justa(GB, 2 * GB) && !justa(GB - 1, 9 * GB) && !justa(9 * GB, GB));
    }
}
