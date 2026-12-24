// Prueba la interfaz en la app real, con clics y teclado simulados y datos de prueba.
// Antes: cargo tauri build --debug --no-bundle. No debe haber otra copia de la app abierta.
// Uso: node pruebas/interfaz.mjs [carpeta para las capturas]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = 'C:/Dev/cargo-target/multisesion/debug/multisesion-net.exe';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'msn interfaz '));
const capturas = process.argv[2];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let fallos = 0;
const comprobar = (que, ok, extra = '') => {
  if (!ok) fallos++;
  console.log(ok ? 'OK   ' : 'FALLO', que, extra);
};

const ps = (accion) => execFileSync('powershell.exe', ['-NoProfile', '-Command', `
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class V { public struct R { public int L,T,Ri,B; } delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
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
[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr d, uint f);
public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
public static string Titulo(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, 300); return s.ToString(); }
public static IntPtr[] Ver(uint pid) { var r = new List<IntPtr>(); EnumWindows((h, l) => {
if (Pid(h) == pid && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero && Titulo(h) != "") r.Add(h); return true; }, IntPtr.Zero); return r.ToArray(); } }
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
${accion}`], { encoding: 'utf8' }).trim();
const pidDe = (id) => Number(ps(`(Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'chrome.exe','msedge.exe' -and $_.CommandLine -like '*${id}*' -and $_.CommandLine -notlike '*--type=*' }).ProcessId`));
const titulos = (pid) => ps(`[V]::Ver(${pid}) | ForEach-Object { [V]::Titulo($_) }`).split(/\r?\n/).filter(Boolean);
const delante = () => Number(ps('[V]::Pid([V]::GetForegroundWindow())'));
const cerrarVentanas = (pid) => ps(`[V]::Ver(${pid}) | ForEach-Object { [void][V]::PostMessage($_, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }`);

const app = spawn(exe, [], {
  env: { ...process.env, MULTISESION_DIR: base, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9377' },
  stdio: 'inherit',
});
const abiertos = [];
let ws, n = 0;
const pendientes = new Map();
const cdp = (method, params = {}) => new Promise((r) => { pendientes.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expression) => {
  const r = (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result;
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
  return r.result.value;
};
async function hasta(que, expresion, ms = 10000) {
  const t = Date.now();
  while (!(await js(expresion))) {
    if (Date.now() - t > ms) { comprobar(que, false, '(tiempo agotado)'); return false; }
    await espera(100);
  }
  comprobar(que, true);
  return true;
}
async function clic(selector, button = 'left') {
  const p = await js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...p, button, clickCount: 1 });
  await espera(120);
}
const CODIGOS = { Enter: 13, Shift: 16, Escape: 27, ArrowUp: 38, ArrowDown: 40 };
async function tecla(key, modifiers = 0) {
  const base = { key, modifiers, windowsVirtualKeyCode: CODIGOS[key] ?? key.toUpperCase().charCodeAt(0) };
  const texto = key === 'Enter' ? '\r' : key.length === 1 && !modifiers ? key : undefined;
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', text: texto, ...base });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await espera(80);
}
const escribir = (text) => cdp('Input.insertText', { text });
async function captura(nombre) {
  if (!capturas) return;
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(capturas, `ui-${nombre}.png`), Buffer.from(r.result.data, 'base64'));
}
const nombres = () => js(`[...document.querySelectorAll('.nombre')].map((e) => e.textContent).join('|')`);
const accion = async (i, cual) => { await clic(`.fila:nth-child(${i}) .mas`); await clic(`#menu [data-accion="${cual}"]`); };

try {
  for (let i = 0; i < 60 && !ws; i++) {
    await espera(200);
    try {
      const t = (await (await fetch('http://127.0.0.1:9377/json')).json()).find((x) => x.type === 'page');
      if (t) { const w = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (w.onopen = r)); ws = w; }
    } catch {}
  }
  ws.onmessage = (m) => { const d = JSON.parse(m.data); pendientes.get(d.id)?.(d); pendientes.delete(d.id); };
  await hasta('Lista vacia explicada', `document.getElementById('vacio')?.hidden === false`);
  await captura('vacia');
  // Al arrancar, el motor web descarta las teclas simuladas hasta terminar el primer dibujo.
  await js(`document.addEventListener('keydown', () => (window.recibeTeclas = true), { once: true }), 0`);
  for (let i = 0; i < 50 && !(await js('window.recibeTeclas === true')); i++) await tecla('Shift');

  // Crear con teclado
  await tecla('n', 2);
  await clic('#guardar');
  comprobar('Exige un nombre', (await js(`document.getElementById('error-formulario').textContent`)).includes('nombre'));
  await escribir('Trabajo ñandú');
  comprobar('El error desaparece al escribir', (await js(`document.getElementById('error-formulario').textContent`)) === '');
  await captura('formulario');
  await tecla('Enter');
  await hasta('Crea con Enter', `document.querySelectorAll('.fila').length === 1`);

  // Crear una de Edge con el raton; el nombre lleva HTML para comprobar que se muestra como texto.
  await clic('#nueva');
  await escribir('<b>Personal</b>');
  await clic('#colores input:nth-child(2)');
  await clic('#navegadores label:nth-child(2)');
  await clic('#url');
  await escribir('file:///C:/');
  await clic('#guardar');
  comprobar('Rechaza una pagina no web', (await js(`document.getElementById('error-formulario').textContent`)).includes('dirección'));
  await js(`document.getElementById('url').select()`);
  await escribir('example.com');
  await clic('#guardar');
  await hasta('Crea la segunda', `document.querySelectorAll('.fila').length === 2`);
  comprobar('El nombre no se interpreta como HTML', (await nombres()) === 'Trabajo ñandú|<b>Personal</b>');

  await accion(1, 'duplicar');
  await hasta('Duplica debajo', `[...document.querySelectorAll('.nombre')][1]?.textContent === 'Trabajo ñandú (copia)'`);

  // Buscar y abrir solo con teclado
  await tecla('Escape');
  await tecla('ArrowDown');
  await tecla('p');
  await escribir('ers');
  comprobar('Escribir filtra desde la lista', (await nombres()) === '<b>Personal</b>', await nombres());
  await tecla('Enter');
  await hasta('Enter abre la primera', `document.querySelector('.abierta') !== null`);
  await tecla('Escape');
  await espera(4000);
  const [trabajo, copia, personal] = await js(`[...document.querySelectorAll('.fila')].map((f) => f.dataset.id)`);
  const pidEdge = pidDe(personal);
  abiertos.push(pidEdge);

  // Abrir con el raton
  await clic('.fila:nth-child(1) .abrir');
  await espera(4000);
  const pidChrome = pidDe(trabajo);
  abiertos.push(pidChrome);
  comprobar('Titulo de la ventana de Edge', titulos(pidEdge).join() === '<b>Personal</b>', titulos(pidEdge).join());
  comprobar('Titulo de la ventana de Chrome', titulos(pidChrome).join() === 'Trabajo ñandú', titulos(pidChrome).join());
  if (capturas) {
    for (const [nombre, pid] of [['chrome', pidChrome], ['edge', pidEdge]]) {
      ps(`[void][V]::SetProcessDPIAware(); $h = @([V]::Ver(${pid}))[0]; $r = New-Object V+R; [void][V]::GetWindowRect($h, [ref]$r)
$b = New-Object Drawing.Bitmap ($r.Ri - $r.L), ($r.B - $r.T); $g = [Drawing.Graphics]::FromImage($b); $d = $g.GetHdc(); [void][V]::PrintWindow($h, $d, 2); $g.ReleaseHdc($d)
$c = $b.Clone((New-Object Drawing.Rectangle 0, 0, ([Math]::Min(900, $b.Width)), 260), $b.PixelFormat); $c.Save('${path.join(capturas, `ui-ventana-${nombre}.png`)}')`);
    }
  }

  // Enfocar: la app esta delante, como cuando el usuario hace clic en ella.
  ps(`[void][V]::Traer(@([V]::Ver(${app.pid}))[0])`);
  await espera(500);
  if (delante() === app.pid) {
    await clic('.fila:nth-child(3) .abrir');
    await espera(800);
    comprobar('Un clic pone delante la sesion abierta', delante() === pidEdge);
    comprobar('Y no abre otra ventana', titulos(pidEdge).length === 1);
  } else console.log('SIN COMPROBAR: Windows no dejo poner la app delante');

  await accion(3, 'ventana');
  await espera(2500);
  comprobar('Nueva ventana', titulos(pidEdge).length === 2, titulos(pidEdge).join(' | '));

  // Menu, tema claro y oscuro
  await clic('.fila:nth-child(2)', 'right');
  comprobar('Clic derecho abre el menu', await js(`document.getElementById('menu').matches(':popover-open')`));
  for (const tema of ['light', 'dark']) {
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tema }] });
    await captura(`menu-${tema}`);
  }
  await tecla('Escape');

  await accion(1, 'editar');
  comprobar('No deja cambiar de navegador con datos', await js(`document.querySelector('[name=navegador]').disabled && !document.getElementById('nota-navegador').hidden`));
  await clic('[data-cerrar]');

  // Borrado
  await accion(3, 'eliminar');
  await espera(300);
  comprobar('No elimina una sesion abierta', await js(`!document.getElementById('aviso').hidden && !document.getElementById('confirmar').open`));
  await captura('aviso');
  cerrarVentanas(pidEdge);
  cerrarVentanas(pidChrome);
  await hasta('La lista se actualiza al cerrar', `document.querySelector('.abierta') === null`, 20000);
  await accion(3, 'eliminar');
  await espera(300);
  await captura('confirmar');
  await tecla('Enter');
  await espera(300);
  comprobar('Enter en la confirmacion cancela', fs.existsSync(path.join(base, 'sessions', personal)) && (await js(`document.querySelectorAll('.fila').length`)) === 3);
  await accion(3, 'eliminar');
  await espera(300);
  await clic('#aceptar');
  await hasta('Elimina tras confirmar', `document.querySelectorAll('.fila').length === 2`);
  comprobar('Sus datos ya no existen', !fs.existsSync(path.join(base, 'sessions', personal)));
  await accion(1, 'vaciar');
  await espera(300);
  await clic('#aceptar');
  await espera(1500);
  comprobar('Vaciar conserva la sesion', !fs.existsSync(path.join(base, 'sessions', trabajo)) && (await nombres()).startsWith('Trabajo ñandú|') && Boolean(copia));
} catch (e) {
  fallos++;
  console.log('FALLO', e);
} finally {
  for (const pid of abiertos.filter(Boolean)) try { cerrarVentanas(pid); } catch {}
  app.kill();
  await espera(1500);
  try { fs.rmSync(base, { recursive: true, maxRetries: 20, retryDelay: 300 }); } catch (e) { console.log('AVISO: quedo', base, e.code); }
  process.exit(fallos ? 1 : 0);
}
