# Instala y desinstala la app de verdad, en una carpeta propia, y comprueba que no deja restos.
# Antes: cargo tauri build. Se niega a seguir si ya hay una instalacion o sesiones guardadas.
$ErrorActionPreference = 'Stop'
$setup = (Get-ChildItem 'C:\Dev\cargo-target\multisesion\release\bundle\nsis\*-setup.exe' | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
$dir = 'C:\Dev\prueba instalador ñ'
$datos = "$env:LOCALAPPDATA\MultiSesionNet"
$clave = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MultiSesion-Net'
$inicio = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$registradas = 'HKCU:\Software\RegisteredApplications'
$claves = 'HKCU:\Software\Clients\StartMenuInternet\MultiSesion-Net', 'HKCU:\Software\Classes\MultiSesionNet.Enlace'
$menu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\MultiSesion-Net.lnk"
if ((Test-Path $datos) -or (Test-Path $clave) -or (Test-Path $claves[0]) -or (Test-Path $claves[1]) -or (Test-Path $dir) -or (Get-Process multisesion-net -ErrorAction SilentlyContinue)) {
  'La app ya esta instalada, abierta o tiene sesiones: no se prueba para no tocarlas.'; exit 2
}
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public class D { delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, F f, IntPtr l);
// Todos los textos visibles del proceso, para explicar un fallo.
public static string Todo(uint pid) { var r = ""; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { F ver = (c, m) => { var s = new StringBuilder(300); GetWindowText(c, s, 300); if (IsWindowVisible(c)) r += "[" + s + "] "; return true; }; ver(h, l); EnumChildWindows(h, ver, IntPtr.Zero); } return true; }, IntPtr.Zero); return r; }
// Cuadro de mensaje del proceso que tenga el boton indicado.
public static IntPtr Cuadro(uint pid, int boton) { var r = IntPtr.Zero; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p);
if (p == pid && IsWindowVisible(h) && GetDlgItem(h, 0xFFFF) != IntPtr.Zero && GetDlgItem(h, boton) != IntPtr.Zero) r = h; return r == IntPtr.Zero; }, IntPtr.Zero); return r; }
public static string Texto(IntPtr h) { var s = new StringBuilder(1000); GetWindowText(GetDlgItem(h, 0xFFFF), s, 1000); return s.ToString(); } }
'@
$script:fallos = 0
$propia = 'HKCU:\Software\multisesion'
$habiaPropia = Test-Path $propia
function Test-Que($que, $ok, $extra = '') { if (!$ok) { $script:fallos++ }; "$(if ($ok) { 'OK   ' } else { 'FALLO' }) $que $extra" }
function Install-App { Start-Process $setup -ArgumentList "/S /D=$dir" -Wait }
function Wait-Cuadro($p, $boton) { for ($i = 0; $i -lt 100; $i++) { $h = [D]::Cuadro($p.Id, $boton); if ($h -ne [IntPtr]::Zero) { return $h }; Start-Sleep -m 200 }; throw "No aparecio el cuadro con el boton $boton. Terminado: $($p.HasExited) $($p.ExitCode). En pantalla: $([D]::Todo($p.Id))" }
# Con _?= el desinstalador no se copia a otra carpeta, asi que se puede esperar a que termine.
function Uninstall-App($modo) { Start-Process "$dir\uninstall.exe" -ArgumentList "$modo _?=$dir" -PassThru }
function Test-Quitada { !(Test-Path "$dir\multisesion-net.exe") -and !(Test-Path $clave) -and !(Test-Path $menu) }
try {
  Install-App
  Test-Que 'Se instala' ((Test-Path "$dir\multisesion-net.exe") -and (Test-Path $clave)) (Get-ItemProperty $clave).DisplayVersion
  Test-Que 'Crea el acceso en el menu Inicio' (Test-Path $menu)
  $app = Start-Process "$dir\multisesion-net.exe" -PassThru
  Start-Sleep 4
  Test-Que 'La app instalada funciona' (!$app.HasExited -and (Test-Path $datos))
  Set-ItemProperty $inicio 'MultiSesion-Net' "`"$dir\multisesion-net.exe`" --oculta"
  # Lo mismo que escribe la app al ofrecerse como navegador (enlaces.rs).
  if (!(Test-Path $registradas)) { [void](New-Item $registradas -Force) }
  Set-ItemProperty $registradas 'MultiSesion-Net' 'Software\Clients\StartMenuInternet\MultiSesion-Net\Capabilities'
  foreach ($c in $claves) { [void](New-Item "$c\prueba" -Force) }
  $sesion = New-Item -ItemType Directory -Force "$datos\sessions\0123456789abcdef0123456789abcdef"
  Set-Content "$sesion\Cookies" 'x'

  (Uninstall-App '/S').WaitForExit()
  Start-Sleep 1
  Test-Que 'Desinstala aunque este abierta' ((Test-Quitada) -and !(Get-Process multisesion-net -ErrorAction SilentlyContinue))
  Test-Que 'Quita el inicio con Windows' (!(Get-ItemProperty $inicio).'MultiSesion-Net')
  Test-Que 'Deja de ofrecerse como navegador' (!(Get-ItemProperty $registradas).'MultiSesion-Net' -and !(Test-Path $claves[0]) -and !(Test-Path $claves[1]))
  Test-Que 'En silencio conserva las sesiones' (Test-Path "$sesion\Cookies")

  Install-App
  $abierto = [IO.File]::Open("$sesion\Cookies", 'Open', 'Read', 'Read')
  $u = Uninstall-App '/P'
  $h = Wait-Cuadro $u 6
  Test-Que 'Pregunta por las sesiones' ([D]::Texto($h) -match 'sesiones|sessions') ([D]::Texto($h) -replace '\s+', ' ')
  [void][D]::PostMessage($h, 0x111, [IntPtr]6, [IntPtr]::Zero)
  $h = Wait-Cuadro $u 4
  Test-Que 'Con una sesion en uso avisa y no borra nada' (Test-Path "$sesion\Cookies") ([D]::Texto($h))
  $abierto.Close()
  [void][D]::PostMessage($h, 0x111, [IntPtr]4, [IntPtr]::Zero)
  [void]$u.WaitForExit(20000)
  Test-Que 'Al reintentar las borra' (!(Test-Path $datos) -and !(Test-Path "$datos.borrar"))
  Test-Que 'No quedan restos del programa' (Test-Quitada)
} catch { Test-Que 'Error' $false $_ } finally {
  if ($abierto) { $abierto.Close() }
  if ($u -and !$u.HasExited) { $u.Kill() }
  # Solo lo que creo esta prueba: al empezar no existia nada de esto.
  Get-Process multisesion-net -ErrorAction SilentlyContinue | Where-Object Path -like "$dir\*" | Stop-Process -Force
  if (Test-Path "$dir\uninstall.exe") { (Uninstall-App '/S').WaitForExit() }
  Start-Sleep 1
  if (!$habiaPropia -and (Test-Path $propia)) { Remove-Item $propia -Recurse }
  foreach ($r in $dir, $datos, "$datos.borrar") { if (Test-Path $r) { Remove-Item $r -Recurse -Force } }
}
exit [int]($script:fallos -gt 0)
