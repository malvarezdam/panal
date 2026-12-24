// Mide RAM, CPU e internet de N sesiones con las mismas paginas, recien creadas y al reabrirlas.
// Uso: node pruebas/consumo.mjs [N] [variante,variante...]   (brave, chrome o edge; con «-ahorro», como los abre la app)
// El trafico se cuenta en un proxy local; las carpetas de datos se borran al terminar.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const N = Number(process.argv[2] ?? 4);
const pedidas = (process.argv[3] ?? 'chrome,edge').split(',');
const PAGINAS = ['https://es.wikipedia.org/wiki/Chile', 'https://www.bbc.com/mundo'];
const EXE = {
  brave: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
};
// Modelos de IA y sugerencias que cada sesion nueva descargaria por separado. No afecta a la navegacion segura.
const AHORRO = 'OptimizationGuideModelDownloading,OptimizationHintsFetching,OptimizationHints,OptimizationTargetPrediction,OptimizationGuideOnDeviceModel';
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

let bytes = 0;
let porHost = {};
const contar = (host, s) => s.on('data', (d) => { bytes += d.length; porHost[host] = (porHost[host] ?? 0) + d.length; });
const proxy = http.createServer((q, r) => {
  const p = http.request(q.url, { method: q.method, headers: q.headers }, (x) => {
    r.writeHead(x.statusCode, x.headers); contar(new URL(q.url).host, x); x.pipe(r);
  });
  p.on('error', () => r.destroy()); q.pipe(p);
});
proxy.on('connect', (q, cliente, cabeza) => {
  const [host, puerto] = q.url.split(':');
  const s = net.connect(puerto, host, () => { cliente.write('HTTP/1.1 200 OK\r\n\r\n'); s.write(cabeza); s.pipe(cliente); cliente.pipe(s); });
  contar(host, s); contar(host, cliente);
  s.on('error', () => cliente.destroy()); cliente.on('error', () => s.destroy());
});
await new Promise((r) => proxy.listen(0, '127.0.0.1', r));

function medir(pids) {
  const filas = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,PrivatePageCount,KernelModeTime,UserModeTime |
     ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.PrivatePageCount) $([double]$_.KernelModeTime + $_.UserModeTime)" }`],
  { encoding: 'utf8' }).trim().split(/\r?\n/).map((l) => l.split(' ').map(Number));
  const mios = new Set(pids);
  for (let n = -1; n !== mios.size;) { n = mios.size; for (const [id, p] of filas) if (mios.has(p)) mios.add(id); }
  const m = filas.filter(([id]) => mios.has(id));
  return { mb: m.reduce((s, f) => s + f[2], 0) / 1048576, cpu: m.reduce((s, f) => s + f[3], 0) / 1e7, procesos: m.length };
}

for (const v of pedidas) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'msn-consumo-'));
  const [nav, ahorro] = v.split('-');
  for (const vez of ['nueva', 'reabierta']) {
    bytes = 0; porHost = {};
    const hijos = [];
    for (let i = 0; i < N; i++) {
      hijos.push(spawn(EXE[nav], [`--user-data-dir=${path.join(raiz, String(i))}`, '--no-first-run', '--no-default-browser-check',
        '--disable-background-mode', '--window-size=640,480', `--proxy-server=127.0.0.1:${proxy.address().port}`,
        `--disable-features=msImplicitSignin${ahorro ? `,${AHORRO}` : ''}`, ...PAGINAS], { stdio: 'ignore' }));
      await espera(700);
    }
    await espera(22000);
    const a = medir(hijos.map((h) => h.pid));
    await espera(8000);
    const b = medir(hijos.map((h) => h.pid));
    const web = Object.entries(porHost).filter(([h]) => /wikipedia|wikimedia|bbc|bbci/.test(h)).reduce((s, [, n]) => s + n, 0);
    console.log(`${v.padEnd(14)} ${vez.padEnd(9)} por sesion: RAM ${Math.round(b.mb / N)} MB | CPU carga ${(a.cpu / N).toFixed(1)} s, reposo ${((b.cpu - a.cpu) / 8 * 100 / N).toFixed(1)} % de un nucleo | internet ${(bytes / N / 1048576).toFixed(1)} MB (paginas ${(web / N / 1048576).toFixed(1)}) | procesos ${Math.round(b.procesos / N)}`);
    console.log('   mayores:', Object.entries(porHost).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([h, n]) => `${h} ${(n / 1048576).toFixed(1)}`).join(', '));
    for (const h of hijos) try { execFileSync('taskkill', ['/PID', String(h.pid)], { stdio: 'ignore' }); } catch {}
    await espera(2500);
    for (const h of hijos) if (h.exitCode === null) try { execFileSync('taskkill', ['/PID', String(h.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
  fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
}
process.exit(0);
