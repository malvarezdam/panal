// Prueba el mosaico en la app real con varias sesiones a la vez.
// Uso: node pruebas/mosaico.mjs [carpeta para las capturas] [numero de sesiones; por defecto, segun la pantalla]
import path from 'node:path';
import { app, base, clic, comprobar, delante, espera, hasta, js, pantalla, pidDe, probar, ps } from './comun.mjs';

let N = Number(process.argv[3]);

/** Compara cada casilla con el marco visible de su ventana real. */
async function descuadre(ids, pids) {
  const huecos = await js(`[...document.querySelectorAll('.casilla')].map((c) => { const r = c.querySelector('.hueco').getBoundingClientRect(); return [c.dataset.id, ...[r.left, r.top, r.width, r.height].map((n) => Math.round(n * devicePixelRatio))]; })`);
  const [origen, ...marcos] = (await ps(`[V]::Origen([V]::App(${app.pid})); ${pids.map((p) => `$v = @([V]::Ver(${p})); if ($v.Count) { [V]::Marco($v[0]) } else { 'nada' }`).join('; ')}`)).split(/\r?\n/);
  const [ox, oy] = origen.split(',').map(Number);
  let peor = 0;
  for (const [id, x, y, w, h] of huecos) {
    const m = marcos[ids.indexOf(id)];
    if (m === 'nada') return Infinity;
    const [a, b, c, d] = m.split(',').map(Number);
    peor = Math.max(peor, Math.abs(a - ox - x), Math.abs(b - oy - y), Math.abs(c - w), Math.abs(d - h));
  }
  return peor;
}
async function encajan(que, ids, pids, ms = 8000) {
  const t = Date.now();
  let d;
  do { await espera(300); d = await descuadre(ids, pids); } while (d > 2 && Date.now() - t < ms);
  comprobar(que, d <= 2, `(descuadre maximo ${d} px)`);
}
await probar(async () => {
  // En una pantalla pequena, 10 ya se ven en miniatura: se usan las que caben como ventanas reales.
  N ||= (await js('screen.width')) >= 1800 ? 10 : 6;
  const ids = await js(`(async () => { const ids = []; for (let i = 0; i < ${N}; i++) { const s = await __TAURI__.core.invoke('crear_sesion', { datos: { nombre: 'Cuenta ' + (i + 1), color: COLORES[i % COLORES.length], navegador: ['chrome', 'edge', ...(instalados.some((x) => x.navegador === 'brave') ? ['brave'] : [])][i] ?? 'chrome', url_inicial: 'https://es.wikipedia.org/wiki/Chile' } }); ids.push(s.id); } await recargar(); return ids; })()`);
  await clic('#ver-mosaico');
  await espera(500);
  comprobar('Mosaico vacio explicado', await js(`!document.getElementById('mosaico-vacio').hidden`));
  for (let i = 0; i < N; i++) {
    await js(`__TAURI__.core.invoke('abrir_sesion', { id: '${ids[i]}', nuevaVentana: false }).then(recargar)`);
    await espera(900);
  }
  // Un navegador recien instalado puede reiniciarse al arrancar: se espera a que cada sesion tenga su ventana.
  let pids = [];
  for (let i = 0; i < 20; i++) {
    pids = (await ps(`$t = Get-CimInstance Win32_Process -Filter "Name='brave.exe' or Name='chrome.exe' or Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(base)}*' -and $_.CommandLine -notlike '*--type=*' }
foreach ($id in ${ids.map((id) => `'${id}'`).join(',')}) { "$(@($t | Where-Object { $_.CommandLine -like "*$id*" -and @([V]::Ver($_.ProcessId)).Count })[0].ProcessId)" }`)).split(/\r?\n/).map(Number);
    if (pids.length === N && pids.every(Boolean)) break;
    await espera(1000);
  }
  await encajan(`${N} sesiones encajan en sus casillas`, ids, pids, 20000);
  await espera(2500);
  await pantalla('completo');

  await clic(`.casilla:nth-child(3) .barra button`);
  await encajan('Ampliar una la lleva a todo el espacio', ids, pids);
  await pantalla('ampliada');
  await clic(`.casilla:nth-child(3) .barra button`);
  await encajan('Y vuelve a su casilla', ids, pids);

  // El boton de maximizar del navegador amplia su casilla.
  await ps(`[void][V]::ShowWindow(@([V]::Ver(${pids[1]}))[0], 3)`);
  await hasta('Maximizar en el navegador amplia su casilla', `document.querySelector('.ampliada')?.dataset.id === '${ids[1]}'`, 5000);
  await encajan('Sin salirse de la app', ids, pids);
  await clic(`.ampliada .barra button`);

  await ps(`$h = [V]::App(${app.pid}); [void][V]::ShowWindow($h, 9); Start-Sleep -m 300; [void][V]::Traer($h)`);
  // En pequeno, 10 sesiones pasan a miniaturas; con sitio, vuelven las ventanas reales.
  if (N >= 6) await hasta('En una ventana pequena pasan a miniaturas', 'miniaturas === true', 5000);
  await ps(`[void][V]::MoveWindow([V]::App(${app.pid}), 0, 0, ${await js('Math.round(screen.availWidth * devicePixelRatio) - 20')}, ${await js('Math.round(screen.availHeight * devicePixelRatio) - 20')}, $true)`);
  await hasta('Al agrandarla vuelven las ventanas reales', 'miniaturas === false', 5000);
  await encajan('Siguen a la app al cambiar de tamano', ids, pids);
  const ventana = (await ps(`$h = [V]::App(${app.pid}); [void][V]::ShowWindow($h, 6); $h.ToInt64()`));
  await espera(800);
  comprobar('Se ocultan al minimizar la app', (await ps(pids.map((p) => `@([V]::Ver(${p})).Count`).join('; '))).split(/\s+/).every((n) => n === '0'));
  await ps(`[void][V]::ShowWindow([IntPtr]${ventana}, 3)`);
  await encajan('Vuelven al restaurarla', ids, pids);

  if ((await delante()) !== app.pid) (await ps(`[void][V]::Traer([V]::App(${app.pid}))`));
  await clic(':nth-child(4 of .fila) .abrir');
  await espera(800);
  comprobar('Elegir en la lista activa su casilla', (await delante()) === pids[3]);

  await clic(`.casilla:nth-child(1) .barra button:last-child`);
  await hasta('Cerrar una reorganiza el resto', `document.querySelectorAll('.casilla').length === ${N - 1}`, 10000);
  await encajan('Las demas encajan', ids.slice(1), pids.slice(1));
  await js(`__TAURI__.core.invoke('abrir_sesion', { id: '${ids[0]}', nuevaVentana: false })`);

  // Volver a la lista suelta las ventanas.
  await clic('#ver-mosaico');
  await espera(2500);
  const sueltas = (await ps(`${pids.slice(1).map((p) => `$h = @([V]::Ver(${p}))[0]; "$([V]::GetWindow($h, 4) -eq [IntPtr]::Zero) $([V]::Marco($h))"`).join('; ')}`)).split(/\r?\n/);
  comprobar('Al salir quedan sueltas y con su tamano', sueltas.every((l) => l.startsWith('True') && Number(l.split(',')[2]) > 700), sueltas[0]);
  const primera = await pidDe(ids[0]);
  const reabierta = Date.now();
  while ((await ps(`@([V]::Ver(${primera})).Count`)) === '0' && Date.now() - reabierta < 10000) await espera(200);
  comprobar('La que se cerro vuelve a tener ventana', (await ps(`@([V]::Ver(${primera})).Count`)) !== '0', `(${Date.now() - reabierta} ms)`);
  const marco = (await ps(`[V]::Marco(@([V]::Ver(${primera}))[0])`));
  comprobar('La que se cerro encogida se abre con tamano normal', Number(marco.split(',')[2]) > 1000, marco);

  // Un cierre brusco de la app no debe llevarse los navegadores.
  await clic('#ver-mosaico');
  await espera(2500);
  app.kill();
  await espera(1500);
  comprobar('Sobreviven si la app muere', (await ps([primera, ...pids.slice(1)].map((p) => `@([V]::Ver(${p})).Count`).join('; '))).split(/\s+/).every((n) => Number(n) > 0));
});
