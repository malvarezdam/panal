// Fase 0: valida aislamiento, persistencia, cierre, identificacion visual y RAM.
// Uso: node pruebas/fase0.mjs <aislamiento|visual|ventanas|ram> <brave|chrome|edge>
// Usa solo carpetas propias dentro de TEMP (o de FASE0_DIR) y las borra al terminar.
import { spawn, execFile, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const [modo, navegador] = process.argv.slice(2);
const RUTAS = {
  brave: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
};
const exe = RUTAS[navegador];
if (!exe || !['aislamiento', 'visual', 'ventanas', 'ram'].includes(modo)) {
  console.error('Uso: node fase0.mjs <aislamiento|visual|ventanas|ram> <brave|chrome|edge>');
  process.exit(2);
}
const raiz = fs.mkdtempSync(path.join(process.env.FASE0_DIR ?? os.tmpdir(), 'msn-fase0-'));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const abiertos = new Set();
const fallos = [];
const comprobar = (nombre, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${nombre} ${extra}`);
  if (!ok) fallos.push(nombre);
};
const ps = (cmd) =>
  execFileSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', maxBuffer: 1e8 });

const servidor = http.createServer((_, res) => {
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><title>Prueba</title><h1>Prueba MultiSesion</h1>');
});
await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${servidor.address().port}/`;

function abrir(dir, extra = []) {
  const p = spawn(exe, [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-mode',
    // Sin esto, Edge inicia sesion solo con la cuenta de Windows y sincroniza cada sesion nueva.
    ...(navegador === 'edge' ? ['--disable-features=msImplicitSignin'] : []), ...extra, url], { stdio: 'ignore' });
  p.fin = new Promise((r) => p.once('exit', (c) => { abiertos.delete(p); r(c); }));
  abiertos.add(p);
  return p;
}

// Cierre normal: equivale a pulsar la X de cada ventana.
async function cerrar(p, limite = 15000) {
  const t = Date.now();
  try { execFileSync('taskkill', ['/PID', String(p.pid)], { stdio: 'ignore' }); } catch {}
  const ok = await Promise.race([p.fin.then(() => true), espera(limite).then(() => false)]);
  return { ok, ms: Date.now() - t };
}

async function borrar(dir) {
  const t = Date.now();
  while (Date.now() - t < 15000) {
    try { fs.rmSync(dir, { recursive: true }); return Date.now() - t; } catch { await espera(200); }
  }
  return -1;
}

async function evaluar(dir, expression) {
  const archivo = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 100; i++) {
    try {
      const puerto = fs.readFileSync(archivo, 'utf8').split('\n')[0].trim();
      const lista = await (await fetch(`http://127.0.0.1:${puerto}/json`)).json();
      const pag = lista.find((x) => x.type === 'page' && x.url.startsWith(url));
      if (pag) {
        const ws = new WebSocket(pag.webSocketDebuggerUrl);
        await new Promise((r, e) => { ws.onopen = r; ws.onerror = e; });
        const msg = await new Promise((r) => {
          ws.onmessage = (m) => r(JSON.parse(m.data));
          ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate',
            params: { expression, awaitPromise: true, returnByValue: true } }));
        });
        ws.close();
        if (msg.result?.exceptionDetails) throw new Error(JSON.stringify(msg.result.exceptionDetails));
        if (msg.result?.result?.value !== undefined) return msg.result.result.value;
      }
    } catch (e) { if (i === 99) throw e; }
    await espera(200);
  }
  throw new Error('No se pudo leer la pagina');
}

const BD = `const bd = await new Promise((r, e) => { const q = indexedDB.open('msn', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('t'); q.onsuccess = () => r(q.result); q.onerror = e; });`;
const guardar = (v) => `(async () => { document.cookie = 'cuenta=${v}; max-age=86400'; localStorage.cuenta = '${v}'; ${BD}
  await new Promise((r) => { const t = bd.transaction('t', 'readwrite'); t.objectStore('t').put('${v}', 'cuenta'); t.oncomplete = r; });
  bd.close(); return 'ok'; })()`;
const leer = `(async () => { ${BD}
  const i = await new Promise((r) => { const q = bd.transaction('t').objectStore('t').get('cuenta'); q.onsuccess = () => r(q.result); });
  bd.close(); return [document.cookie, localStorage.cuenta ?? '', i ?? ''].join('|'); })()`;
const esperado = (v) => `cuenta=${v}|${v}|${v}`;

async function aislamiento() {
  const A = path.join(raiz, 'A'), B = path.join(raiz, 'B');
  const dep = ['--remote-debugging-port=0'];
  let a = abrir(A, dep), b = abrir(B, dep);
  await evaluar(A, guardar('ana'));
  const vacio = await evaluar(B, leer);
  comprobar('B no ve los datos de A', vacio === '||', JSON.stringify(vacio));
  await evaluar(B, guardar('beto'));
  comprobar('A conserva su cuenta', (await evaluar(A, leer)) === esperado('ana'));
  comprobar('B conserva su cuenta', (await evaluar(B, leer)) === esperado('beto'));
  await espera(2000);
  for (const [n, p] of [['A', a], ['B', b]]) {
    const c = await cerrar(p);
    comprobar(`${n}: el proceso termina al cerrar`, c.ok, `${c.ms} ms`);
  }
  for (const d of [A, B]) fs.rmSync(path.join(d, 'DevToolsActivePort'), { force: true });
  a = abrir(A, dep); b = abrir(B, dep);
  comprobar('A persiste tras reabrir', (await evaluar(A, leer)) === esperado('ana'));
  comprobar('B persiste tras reabrir', (await evaluar(B, leer)) === esperado('beto'));
  await espera(12000); // margen para que apareciera un inicio de sesion automatico
  await cerrar(a); await cerrar(b);
  for (const d of [A, B]) {
    const pref = JSON.parse(fs.readFileSync(path.join(d, 'Default', 'Preferences'), 'utf8'));
    const n = (pref.account_info ?? []).length;
    comprobar(`${path.basename(d)}: el navegador no inicia sesion solo`, n === 0, `(${n} cuentas)`);
  }
  for (const d of [A, B]) {
    const ms = await borrar(d);
    comprobar(`Carpeta ${path.basename(d)} borrada`, ms >= 0 && !fs.existsSync(d), `${ms} ms`);
  }
}

function capturar(pid, destino) {
  return ps(`
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public class W { [StructLayout(LayoutKind.Sequential)] public struct R { public int L,T,Ri,B; }
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr d, uint f); }
'@
[void][W]::SetProcessDPIAware()
$p = Get-Process -Id ${pid}; $r = New-Object W+R
[void][W]::GetWindowRect($p.MainWindowHandle, [ref]$r)
$b = New-Object Drawing.Bitmap ($r.Ri-$r.L), ($r.B-$r.T)
$g = [Drawing.Graphics]::FromImage($b); $h = $g.GetHdc()
[void][W]::PrintWindow($p.MainWindowHandle, $h, 2); $g.ReleaseHdc($h)
$b.Save('${destino}'); $p.MainWindowTitle`).trim();
}

async function visual() {
  const dir = path.join(raiz, 'V');
  const p = abrir(dir, ['--install-autogenerated-theme=220,40,40', '--window-name=Trabajo', '--window-size=900,500']);
  await espera(7000);
  const img = path.join(process.env.FASE0_DIR ?? os.tmpdir(), `visual-${navegador}.png`);
  console.log('Titulo:', capturar(p.pid, img), '\nCaptura:', img);
  await cerrar(p);
}

// Lista las ventanas visibles de un proceso; con cerrar=n envia WM_CLOSE a las n primeras.
function listarVentanas(pid, cerrar = 0) {
  return ps(`
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class V { delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
public static string[] Ver(uint pid, int n) { var r = new List<string>();
EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p);
if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(300); GetWindowText(h, s, 300);
if (r.Count < n) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); r.Add("[" + s + "]"); } return true; }, IntPtr.Zero);
return r.ToArray(); } }
'@
[V]::Ver(${pid}, ${cerrar})`).split(/\r?\n/).filter(Boolean);
}

async function ventanas() {
  const dir = path.join(raiz, 'M');
  const p = abrir(dir);
  await espera(5000);
  console.log('Ventanas al abrir:', listarVentanas(p.pid).join(' '));
  const segunda = abrir(dir, ['--new-window']);
  await Promise.race([segunda.fin, espera(5000)]);
  comprobar('La segunda ventana usa el proceso ya abierto', !abiertos.has(segunda));
  await espera(1500);
  const antes = listarVentanas(p.pid, 1);
  await espera(2500);
  const despues = listarVentanas(p.pid);
  console.log('Antes:', antes.join(' '), '| Tras cerrar una:', despues.join(' '));
  comprobar('Sigue abierta al cerrar una de dos', abiertos.has(p) && despues.length < antes.length);
  listarVentanas(p.pid, 99);
  const fin = await Promise.race([p.fin.then(() => true), espera(10000).then(() => false)]);
  comprobar('Termina al cerrar la ultima ventana', fin, fin ? '' : listarVentanas(p.pid).join(' '));
}

// Memoria privada reservada (commit) del arbol de procesos. No depende de recortes de Windows.
async function memoria(pids) {
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,PrivatePageCount |
     ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.PrivatePageCount)" }`], { maxBuffer: 1e7 });
  const filas = stdout.trim().split(/\r?\n/).map((l) => l.split(' ').map(Number));
  const incl = new Set(pids);
  for (let n = -1; n !== incl.size;) {
    n = incl.size;
    for (const [id, padre] of filas) if (incl.has(padre)) incl.add(id);
  }
  const mias = filas.filter(([id]) => incl.has(id));
  return { mb: Math.round(mias.reduce((t, f) => t + f[2], 0) / 1048576), procesos: mias.length };
}

// Tres lecturas espaciadas, para ver si el valor es estable.
async function memoriaEstable(pids) {
  const lecturas = [];
  await espera(8000);
  for (let i = 0; i < 3; i++) { if (i) await espera(4000); lecturas.push(await memoria(pids)); }
  return { ...lecturas.at(-1), max: Math.max(...lecturas.map((l) => l.mb)), lecturas: lecturas.map((l) => l.mb).join(', ') };
}

async function ram() {
  const separadas = async () => {
    const ps4 = [];
    for (let i = 1; i <= 4; i++) { ps4.push(abrir(path.join(raiz, `S${i}`))); await espera(500); }
    const m = await memoriaEstable(ps4.map((p) => p.pid));
    await Promise.all(ps4.map((p) => cerrar(p)));
    return m;
  };
  const compartida = async () => {
    const dir = path.join(raiz, 'comun');
    const p = abrir(dir, ['--profile-directory=ses-1']);
    await espera(3000);
    for (let i = 2; i <= 4; i++) { abrir(dir, [`--profile-directory=ses-${i}`]); await espera(1000); }
    const m = await memoriaEstable([p.pid]);
    comprobar('Se crearon los 4 perfiles compartidos', fs.readdirSync(dir).filter((n) => n.startsWith('ses-')).length === 4);
    listarVentanas(p.pid, 99);
    await Promise.race([p.fin, espera(8000)]);
    return m;
  };
  const s = await separadas();
  const c = await compartida();
  console.log(`Separadas : ${s.mb} MB, ${s.procesos} procesos (lecturas: ${s.lecturas})`);
  console.log(`Compartida: ${c.mb} MB, ${c.procesos} procesos (lecturas: ${c.lecturas})`);
  console.log(`Diferencia final: ${s.mb - c.mb} MB; entre maximos: ${s.max - c.max} MB (limite: 1536 MB)`);
}

try {
  console.log(`== ${modo} / ${navegador}`);
  await { aislamiento, visual, ventanas, ram }[modo]();
} catch (e) {
  fallos.push(e.message); console.error('ERROR', e);
} finally {
  // Ultimo recurso: solo los procesos que abrio este script.
  for (const p of [...abiertos]) {
    console.log('AVISO: cierre forzado del proceso', p.pid);
    try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
  if ((await borrar(raiz)) < 0) console.log('AVISO: no se pudo borrar', raiz);
  servidor.closeAllConnections(); servidor.close();
}
process.exit(fallos.length ? 1 : 0);
