// Prueba en la app real: rendimiento, aislamiento en cada navegador, cache y casos dificiles.
// Uso: node pruebas/calidad.mjs [carpeta para las capturas]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { accion, app, base, captura, cerrarVentanas, clic, comprobar, conectar, entorno, espera, hasta, js, otraCopia, pidDe, probar, ps, titulos } from './comun.mjs';

const panel = await ps(`while ([V]::App(${app.pid}) -eq [IntPtr]::Zero) { Start-Sleep -m 10 }; [int]((Get-Date) - (Get-Process -Id ${app.pid}).StartTime).TotalMilliseconds`);

// Pagina que informa de lo que ve guardado y despues guarda su cuenta en los tres almacenes.
const PAGINA = `<!doctype html><title>Prueba</title><script>(async () => {
  const v = new URLSearchParams(location.search);
  const bd = await new Promise((r) => { const q = indexedDB.open('msn', 1); q.onupgradeneeded = () => q.result.createObjectStore('t'); q.onsuccess = () => r(q.result); });
  const db = await new Promise((r) => { const q = bd.transaction('t').objectStore('t').get('c'); q.onsuccess = () => r(q.result ?? ''); });
  const visto = [document.cookie, localStorage.cuenta ?? '', db].join('|');
  const c = v.get('cuenta');
  if (c) {
    document.cookie = 'cuenta=' + c + '; max-age=86400'; localStorage.cuenta = c;
    await new Promise((r) => { const t = bd.transaction('t', 'readwrite'); t.objectStore('t').put(c, 'c'); t.oncomplete = r; });
  }
  await fetch('/visto?' + new URLSearchParams({ paso: v.get('paso'), visto }));
})()</script>`;
const visto = {};
const web = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/visto') visto[u.searchParams.get('paso')] = u.searchParams.get('visto');
  r.setHeader('content-type', 'text/html');
  r.end(u.pathname === '/' ? PAGINA : '');
}).listen(0, '127.0.0.1');
await new Promise((r) => web.once('listening', r));
const pagina = (paso, cuenta = '') => `http://127.0.0.1:${web.address().port}/?paso=${paso}&cuenta=${cuenta}`;
const completo = (c) => `cuenta=${c}|${c}|${c}`;

async function llega(paso, ms = 25000) {
  const t = Date.now();
  while (!(paso in visto) && Date.now() - t < ms) await espera(200);
  return visto[paso] ?? '(no llego)';
}
const llamar = (orden, datos) => js(`__TAURI__.core.invoke('${orden}', ${JSON.stringify(datos)}).then(async (r) => { await recargar(); return r?.id ?? r ?? null; })`);
const datos = (nombre, navegador, url_inicial) => ({ nombre, color: '#2f6bd8', navegador, url_inicial });
const abierta = (id) => `sesiones.find((s) => s.id === '${id}').abierta`;

await probar(async () => {
  const lista = await js(`(async () => { for (let i = 0; i < 50 && !performance.getEntriesByName('first-contentful-paint').length; i++) await new Promise((r) => setTimeout(r, 50)); return performance.timeOrigin + performance.getEntriesByName('first-contentful-paint')[0].startTime; })()`);
  const inicio = Number(await ps(`[DateTimeOffset]::new((Get-Process -Id ${app.pid}).StartTime).ToUnixTimeMilliseconds()`));
  comprobar('Panel visible en menos de 1 s', Number(panel) < 1000, `(ventana ${panel} ms, contenido ${Math.round(lista - inicio)} ms)`);

  // Aislamiento: dos sesiones por navegador, creadas y abiertas por la app
  const navegadores = await js(`instalados.map((i) => i.navegador)`);
  const s = {};
  let guardadas = 0;
  for (const n of navegadores) {
    s[n] = { a: await llamar('crear_sesion', { datos: datos(`👩‍💻 Niñez ${n}`, n, pagina(`${n}-a1`, 'ana')) }) };
    await llamar('abrir_sesion', { id: s[n].a, nuevaVentana: false });
  }
  for (const n of navegadores) {
    comprobar(`${n}: una sesion nueva empieza vacia`, (await llega(`${n}-a1`)) === '||', visto[`${n}-a1`]);
    guardadas = Date.now();
    s[n].b = await llamar('crear_sesion', { datos: datos(`B ${n}`, n, pagina(`${n}-b1`, 'beto')) });
    await llamar('abrir_sesion', { id: s[n].b, nuevaVentana: false });
  }
  for (const n of navegadores) comprobar(`${n}: B no ve la cuenta de A`, (await llega(`${n}-b1`)) === '||', visto[`${n}-b1`]);
  const chrome = navegadores.includes('chrome') ? 'chrome' : navegadores[0];
  comprobar('Emoji y tildes en el titulo', chrome !== 'chrome' || (await titulos(await pidDe(s.chrome.a))).join() === '👩‍💻 Niñez chrome');
  comprobar('Emoji entero en la ficha', (await js(`document.querySelector('.ficha').textContent`)) === '👩‍💻');

  // Reposo con todas abiertas; de paso, margen para que Edge intentara iniciar sesion solo
  const cpu = () => ps(`$t = Get-CimInstance Win32_Process; $ids = @(${app.pid}); for ($i = 0; $i -lt 4; $i++) { $ids += @($t | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $ids -contains $_.ParentProcessId }).ProcessId }
(Get-Process -Id ($ids | Where-Object { $_ } | Select-Object -Unique) -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum.ToString([Globalization.CultureInfo]::InvariantCulture)`);
  await espera(2000);
  const [c0, t0] = [Number(await cpu()), Date.now()];
  await espera(12000);
  const uso = ((Number(await cpu()) - c0) / ((Date.now() - t0) / 1000)) * 100;
  comprobar('Menos de 1 % de CPU en reposo', uso < 1, `(${uso.toFixed(2)} % de un nucleo con ${navegadores.length * 2} sesiones abiertas)`);

  // Cierre forzado de A y normal de B. Chrome guarda las cookies en disco cada 30 s: lo que se
  // haga justo antes de un corte se pierde, como en cualquier ventana suya.
  await espera(Math.max(0, 36000 - (Date.now() - guardadas)));
  for (const n of navegadores) {
    await ps(`Stop-Process -Id ${await pidDe(s[n].a)} -Force`);
    await cerrarVentanas(await pidDe(s[n].b));
  }
  await hasta('Se detectan los cierres', `sesiones.every((s) => !s.abierta)`, 20000);
  for (const n of navegadores) {
    const cuentas = ['a', 'b'].map((x) => JSON.parse(fs.readFileSync(path.join(base, 'sessions', s[n][x], 'Default', 'Preferences'), 'utf8')).account_info?.length ?? 0);
    comprobar(`${n}: no inicia sesion solo`, cuentas.join() === '0,0', cuentas.join());
  }

  // Cache: se limpia desde el menu y se conserva la cuenta
  await js('medir()');
  await captura('tamanos');
  comprobar('Muestra el tamano', /· \d+ MB/.test(await js(`document.querySelector('.detalle').textContent`)), await js(`document.querySelector('.detalle').textContent`));
  for (const [i, n] of navegadores.entries()) {
    const antes = await js(`tamanos['${s[n].b}']`);
    await accion(navegadores.length + i + 1, 'cache');
    await hasta(`${n}: avisa de lo liberado`, `!document.getElementById('aviso').hidden && document.getElementById('aviso').classList.contains('bien')`);
    const despues = await js(`tamanos['${s[n].b}']`);
    comprobar(`${n}: limpiar la cache libera espacio`, antes.cache > 0 && despues.cache === 0 && despues.total < antes.total, `${(antes.total / 1e6).toFixed(1)} -> ${(despues.total / 1e6).toFixed(1)} MB`);
  }
  await captura('cache');

  // Las dos conservan sus datos: A tras el cierre forzado, B sin cache
  for (const n of navegadores) {
    for (const x of ['a', 'b']) {
      await llamar('editar_sesion', { id: s[n][x], datos: datos(`${x} ${n}`, n, pagina(`${n}-${x}2`)) });
      await llamar('abrir_sesion', { id: s[n][x], nuevaVentana: n === 'brave' }); // Brave no repite la pagina inicial
    }
  }
  for (const n of navegadores) {
    comprobar(`${n}: A conserva su cuenta tras un cierre forzado`, (await llega(`${n}-a2`)) === completo('ana'), visto[`${n}-a2`]);
    comprobar(`${n}: B conserva la suya sin la cache`, (await llega(`${n}-b2`)) === completo('beto'), visto[`${n}-b2`]);
  }
  await hasta('Siguen abiertas', abierta(s[chrome].a));
  const ocupada = await js(`__TAURI__.core.invoke('limpiar_cache', { id: '${s[chrome].a}' }).catch((e) => e.codigo)`);
  comprobar('No limpia una sesion abierta', ocupada === 'abierta', ocupada);

  // Navegador desinstalado: la sesion sigue en la lista y se explica el problema
  const primera = navegadores[0];
  await cerrarVentanas(await pidDe(s[primera].a));
  await hasta('Se cierra', `!${abierta(s[primera].a)}`, 20000);
  app.kill();
  await espera(1000);
  entorno.env.MULTISESION_SIN = { brave: 'brave.exe', chrome: 'chrome.exe', edge: 'msedge.exe' }[primera];
  const nueva = otraCopia();
  await conectar();
  await hasta('La app abre sin ese navegador', `typeof recargar === 'function' && document.querySelectorAll('.fila').length === ${navegadores.length * 2}`);
  await clic(':nth-child(1 of .fila) .abrir');
  await hasta('Explica que falta el navegador', `/No se encontró/.test(document.getElementById('aviso').textContent)`);
  await clic('#nueva');
  comprobar('Y no lo ofrece para sesiones nuevas', !(await js(`[...document.querySelectorAll('[name=navegador]')].map((r) => r.value).includes('${primera}')`)));
  comprobar('Sus datos siguen ahi', fs.existsSync(path.join(base, 'sessions', s[primera].a, 'Default')));
  nueva.kill();
});
