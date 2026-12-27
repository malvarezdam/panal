// Herramientas comunes: arranca la app con datos de prueba y la maneja con clics y teclado simulados.
// Antes: cargo tauri build --debug --no-bundle. No debe haber otra copia de la app abierta.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const exe = process.env.MULTISESION_EXE ?? 'C:/Dev/cargo-target/multisesion/debug/multisesion-net.exe';
export const base = fs.mkdtempSync(path.join(os.tmpdir(), 'msn interfaz '));
export const capturas = process.argv[2];
export const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let fallos = 0;
export const comprobar = (que, ok, extra = '') => {
  if (!ok) fallos++;
  console.log(ok ? 'OK   ' : 'FALLO', que, extra);
};

// Funciones de Windows, compiladas una sola vez para que cada consulta sea rapida.
const dll = path.join(os.tmpdir(), `msn-ventanas-${process.pid}.dll`);
execFileSync('powershell.exe', ['-NoProfile', '-Command', `
Add-Type -OutputAssembly '${dll}' -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class V { public struct R { public int L,T,Ri,B; } delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, IntPtr e);
// Una tecla sin asignar da permiso para cambiar la ventana activa.
public static bool Traer(IntPtr h) { keybd_event(0xE8, 0, 0, IntPtr.Zero); keybd_event(0xE8, 0, 2, IntPtr.Zero); return SetForegroundWindow(h); }
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
[DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int n);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int t, bool r);
public static IntPtr App(uint pid) { foreach (var h in Ver(pid)) if (Titulo(h) == "MultiSesion-Net") return h; return IntPtr.Zero; }
public static string Marco(IntPtr h) { R r; DwmGetWindowAttribute(h, 9, out r, 16); return r.L + "," + r.T + "," + (r.Ri - r.L) + "," + (r.B - r.T); }
[DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref P p);
public struct P { public int X, Y; }
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetMenuString(IntPtr m, uint i, StringBuilder s, int n, uint f);
[DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr m);
[DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h, int id, uint m, uint k);
[DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h, int id);
public static string Clase(IntPtr h) { var s = new StringBuilder(100); GetClassName(h, s, 100); return s.ToString(); }
public static IntPtr DeClase(uint pid, string clase) { var r = IntPtr.Zero; EnumWindows((h, l) => { if (Pid(h) == pid && Clase(h) == clase) r = h; return r == IntPtr.Zero; }, IntPtr.Zero); return r; }
// Opciones del menu desplegado, preguntadas a la propia ventana del menu.
public static string[] Menu(IntPtr h) { var m = SendMessage(h, 0x01E1, IntPtr.Zero, IntPtr.Zero); var r = new List<string>(); for (uint i = 0; i < GetMenuItemCount(m); i++) { var s = new StringBuilder(200); GetMenuString(m, i, s, 200, 0x400); r.Add(s.ToString()); } return r.ToArray(); }
public static void Teclas(params byte[] t) { foreach (var k in t) keybd_event(k, 0, 0, IntPtr.Zero); Array.Reverse(t); foreach (var k in t) keybd_event(k, 0, 2, IntPtr.Zero); }
public static string Origen(IntPtr h) { var p = new P(); ClientToScreen(h, ref p); return p.X + "," + p.Y; }
[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr d, uint f);
public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
public static string Titulo(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, 300); return s.ToString(); }
public static IntPtr[] Ver(uint pid) { var r = new List<IntPtr>(); EnumWindows((h, l) => {
if (Pid(h) == pid && IsWindowVisible(h) && (GetWindow(h, 4) == IntPtr.Zero || Titulo(GetWindow(h, 4)) == "MultiSesion-Net") && Titulo(h) != "") r.Add(h); return true; }, IntPtr.Zero); return r.ToArray(); } }
'@
`]);
// Una sola PowerShell atiende todas las consultas: arrancar una cada vez era muy lento.
const consola = spawn('powershell.exe', ['-NoProfile', '-Command', `
Add-Type -AssemblyName System.Drawing; Add-Type -Path '${dll}'; [void][V]::SetProcessDPIAware()
while ($null -ne ($l = [Console]::In.ReadLine())) {
  try { $o = Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($l))) | Out-String -Width 4000 } catch { $o = "ERROR $_" }
  [Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(">$o")))
}`], { stdio: ['pipe', 'pipe', 'inherit'] });
const respuestas = [];
readline.createInterface({ input: consola.stdout }).on('line', (l) => respuestas.shift()(Buffer.from(l, 'base64').toString('utf8').slice(1).trim()));
export async function ps(accion) {
  const r = await new Promise((listo) => { respuestas.push(listo); consola.stdin.write(`${Buffer.from(accion).toString('base64')}\n`); });
  if (r.startsWith('ERROR ')) throw new Error(r);
  return r;
}
/** Proceso principal de una sesion. Espera si aun convive con otro que se esta apagando. */
export async function pidDe(id) {
  for (let i = 0; i < 30; i++) {
    const pids = (await ps(`(Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'brave.exe','chrome.exe','msedge.exe' -and $_.CommandLine -like '*${id}*' -and $_.CommandLine -notlike '*--type=*' }).ProcessId`)).split(/\s+/).filter(Boolean);
    if (pids.length === 1) return Number(pids[0]);
    await espera(500);
  }
  throw new Error(`No se encontro un unico proceso para ${id}`);
}
export const titulos = async (pid) => (await ps(`[V]::Ver(${pid}) | ForEach-Object { [V]::Titulo($_) }`)).split(/\r?\n/).filter(Boolean);
export const delante = async () => Number(await ps('[V]::Pid([V]::GetForegroundWindow())'));
export const cerrarVentanas = (pid) => ps(`[V]::Ver(${pid}) | ForEach-Object { [void][V]::PostMessage($_, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }`);

export const entorno = {
  env: { ...process.env, MULTISESION_DIR: base, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9377' },
  stdio: 'inherit',
};
export const app = spawn(exe, [], entorno);
export const otraCopia = (...args) => spawn(exe, args, entorno);
let ws, n = 0;
const pendientes = new Map();
export const cdp = (method, params = {}) => new Promise((r) => { pendientes.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
export const js = async (expression) => {
  const r = (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result;
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
  return r.result.value;
};
export async function hasta(que, expresion, ms = 10000) {
  const t = Date.now();
  while (!(await js(expresion))) {
    if (Date.now() - t > ms) { comprobar(que, false, '(tiempo agotado)'); return false; }
    await espera(100);
  }
  comprobar(que, true);
  return true;
}
export async function clic(selector, button = 'left') {
  const p = await js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...p, button, clickCount: 1 });
  await espera(120);
}
const CODIGOS = { Enter: 13, Shift: 16, Escape: 27, ArrowUp: 38, ArrowDown: 40, F7: 118, F9: 120, F10: 121 };
export async function tecla(key, modifiers = 0) {
  const base = { key, modifiers, windowsVirtualKeyCode: CODIGOS[key] ?? key.toUpperCase().charCodeAt(0) };
  const texto = key === 'Enter' ? '\r' : key.length === 1 && !modifiers ? key : undefined;
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', text: texto, ...base });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await espera(80);
}
export const escribir = (text) => cdp('Input.insertText', { text });
export async function captura(nombre) {
  if (!capturas) return;
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(capturas, `ui-${nombre}.png`), Buffer.from(r.result.data, 'base64'));
}
/** Captura la app tal como se ve en pantalla, con los navegadores encima. */
export const pantalla = async (nombre) => capturas && (await ps(`[void][V]::SetProcessDPIAware(); $h = [V]::App(${app.pid}); [void][V]::Traer($h); Start-Sleep -m 700
$f = [V]::Pid([V]::GetForegroundWindow()); if ($f -eq ${app.pid}) { $r = New-Object V+R; [void][V]::GetWindowRect($h, [ref]$r)
$b = New-Object Drawing.Bitmap ($r.Ri - $r.L), ($r.B - $r.T); [Drawing.Graphics]::FromImage($b).CopyFromScreen($r.L, $r.T, 0, 0, $b.Size)
$c = New-Object Drawing.Bitmap $b, ([int]($b.Width * .6)), ([int]($b.Height * .6)); $c.Save('${path.join(capturas, `mosaico-${nombre}.png`)}') }`));
export const nombres = () => js(`[...document.querySelectorAll('.nombre')].map((e) => e.textContent).join('|')`);
export const accion = async (i, cual) => { await clic(`:nth-child(${i} of .fila) .mas`); await clic(`#menu [data-accion="${cual}"]`); };

/** Se conecta a la interfaz de la copia de la app que este en marcha. */
export async function conectar() {
  ws = undefined;
  for (let i = 0; i < 60 && !ws; i++) {
    await espera(200);
    try {
      const t = (await (await fetch('http://127.0.0.1:9377/json')).json()).find((x) => x.type === 'page');
      if (t) { const w = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (w.onopen = r)); ws = w; }
    } catch {}
  }
  ws.onmessage = (m) => { const d = JSON.parse(m.data); pendientes.get(d.id)?.(d); pendientes.delete(d.id); };
}

/** Ejecuta la prueba y limpia siempre: cierra lo que abrio y borra sus datos. */
export async function probar(cuerpo) {
  try {
    await conectar();
    await hasta('La app carga', `typeof recargar === 'function' && document.getElementById('ver-mosaico')?.textContent !== ''`);
    // Al arrancar, el motor web descarta las teclas simuladas hasta terminar el primer dibujo.
    await js(`document.addEventListener('keydown', () => (window.recibeTeclas = true), { once: true }), 0`);
    for (let i = 0; i < 50 && !(await js('window.recibeTeclas === true')); i++) await tecla('Shift');
    await idioma('es');
    await cuerpo();
  } catch (e) {
    fallos++;
    console.log('FALLO', e);
  } finally {
    app.kill();
    // Solo procesos cuya carpeta de datos es la de esta prueba.
    await ps(`Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'brave.exe','chrome.exe','msedge.exe' -and $_.CommandLine -like '*${path.basename(base)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`);
    await espera(1000);
    try { fs.rmSync(base, { recursive: true, maxRetries: 20, retryDelay: 300 }); } catch (e) { console.log('AVISO: quedo', base, e.code); }
    consola.kill();
    await espera(300);
    fs.rmSync(dll, { force: true });
    process.exit(fallos ? 1 : 0);
  }
}
export const idioma = (v) => js(`(() => { const s = document.getElementById('idioma'); s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`);
