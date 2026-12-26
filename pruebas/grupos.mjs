// Prueba los grupos y la apertura de varias sesiones en la app real, y mide lo que gastan.
// Uso: node pruebas/grupos.mjs [carpeta para las capturas] [sesiones] [navegador] [pagina]
// Con muchas sesiones exige mucha memoria: subir poco a poco. La app se detiene sola si falta.
import os from 'node:os';
import path from 'node:path';
import { app, base, captura, clic, comprobar, delante, espera, hasta, js, pantalla, probar, ps, tecla } from './comun.mjs';

const N = Number(process.argv[3] ?? 14);
const navegador = process.argv[4] ?? 'brave';
const PAGINA = process.argv[5] ?? 'https://es.wikipedia.org/wiki/Chile';
const poner = (id, v) => js(`(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const texto = (id) => js(`document.getElementById('${id}').textContent`);
const gb = (n) => (n / 2 ** 30).toFixed(1);

function procesador() {
  const t = os.cpus().map((c) => c.times);
  return { parado: t.reduce((s, x) => s + x.idle, 0), total: t.reduce((s, x) => s + Object.values(x).reduce((a, b) => a + b, 0), 0) };
}
async function uso(ms) {
  const a = procesador(); await espera(ms); const b = procesador();
  return Math.round(100 * (1 - (b.parado - a.parado) / (b.total - a.total)));
}
/** Memoria reservada y numero de procesos de los navegadores de esta prueba. */
const gasto = async () => (await ps(`$t = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,PrivatePageCount,CommandLine -Filter "Name='brave.exe' or Name='chrome.exe' or Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(base)}*' }
$r = $t | Where-Object { $_.CommandLine -notlike '*--type=*' }; $ids = @($r.ProcessId); $m = $t | Where-Object { $ids -contains $_.ProcessId -or $ids -contains $_.ParentProcessId }
"$(($m | Measure-Object PrivatePageCount -Sum).Sum) $(@($m).Count) $($ids.Count)"`)).split(' ').map(Number);

await probar(async () => {
  // 100 sesiones sin abrir ningun navegador: limites, lista y reparto de las casillas.
  const llamar = (orden, datos) => js(`__TAURI__.core.invoke('${orden}', ${JSON.stringify(datos)}).catch((e) => e.codigo + ' ' + e.detalle)`);
  const lote = (cantidad) => llamar('crear_varias', { cantidad, colores: ['#2f6bd8', '#c93038'], datos: { nombre: 'Lleno', color: '#2f6bd8', navegador, url_inicial: null } });
  comprobar('No admite 101', (await lote(101)) === 'lleno 100');
  comprobar('Crea 100 de una vez', (await lote(100)).length === 100);
  await js('recargar()');
  comprobar('Se ven en 10 grupos de 10', await js(`document.querySelectorAll('.grupo').length === 10 && [...document.querySelectorAll('.cuenta')].every((c) => c.textContent === '10/10')`));
  await clic('#nueva');
  comprobar('Con 100 avisa en vez de crear otra', (await texto('aviso')).includes('100') && !(await js(`document.getElementById('formulario').open`)));
  await clic('[data-grupo="1"] .plegar');
  comprobar('Un grupo se pliega', await js(`document.querySelectorAll('.fila').length === 90`));
  await clic('[data-grupo="1"] .plegar');
  await captura('cien');
  await clic('#ver-mosaico');
  await espera(700);
  const cuadricula = await js(`(() => { const real = sesiones; sesiones = real.map((s) => ({ ...s, abierta: true })); pintarMosaico();
    const a = document.getElementById('casillas').getBoundingClientRect();
    const r = [...document.querySelectorAll('.hueco')].map((h) => h.getBoundingClientRect());
    const x = { n: r.length, miniaturas, ancho: Math.round(r[0].width), alto: Math.round(r[0].height), dentro: r.every((c) => c.right <= a.right + 1 && c.bottom <= a.bottom + 1 && c.width > 60 && c.height > 40) };
    return x; })()`);
  comprobar('100 casillas caben a la vez', cuadricula.n === 100 && cuadricula.miniaturas && cuadricula.dentro, `(cada una ${cuadricula.ancho}x${cuadricula.alto})`);
  await captura('cien-casillas');
  await js(`recargar()`);
  await clic('#ver-mosaico');
  await clic('[data-grupo="10"] .mas');
  await clic('#menu-grupo [data-accion="eliminar"]');
  await espera(300);
  await tecla('Enter');
  comprobar('Eliminar un grupo pide confirmacion', await js(`document.querySelectorAll('.fila').length === 100`));
  await js(`(async () => { for (const s of sesiones) await __TAURI__.core.invoke('eliminar_sesion', { id: s.id }); await recargar(); })()`);

  // Abrir varias desde el cuadro.
  await clic('#varias');
  await poner('cantidad', N);
  await poner('navegador-varias', navegador);
  await poner('url-varias', 'file:///C:/');
  await clic('#abrir-varias');
  await espera(300);
  comprobar('Rechaza una pagina no web', (await texto('error-varias')).includes('dirección') && (await js('sesiones.length')) === 0);
  await poner('url-varias', PAGINA);
  console.log('     ', await texto('nota-memoria'));
  await captura('varias');
  const antes = os.freemem(), inicio = Date.now();
  await clic('#abrir-varias');
  await hasta('Empieza a abrirlas en el mosaico', `conMosaico && tanda !== null`, 5000);
  let anteriores = 0, minimo = antes;
  while (await js('tanda !== null')) {
    const n = await js('tanda?.hechas ?? 0');
    minimo = Math.min(minimo, os.freemem());
    if (n >= anteriores + 10) {
      anteriores = n;
      const [mem, procesos] = await gasto();
      console.log(`      ${n} abiertas a los ${Math.round((Date.now() - inicio) / 1000)} s: ${gb(mem)} GB reservados, ${procesos} procesos, ${gb(os.freemem())} GB libres`);
    }
    await espera(1000);
  }
  console.log('     ', await texto('aviso'), `(${Math.round((Date.now() - inicio) / 1000)} s, minimo libre ${gb(minimo)} GB)`);
  const abiertas = await js(`sesiones.filter((s) => s.abierta).length`);
  comprobar(`Abre ${N}`, abiertas === N, `(${abiertas})`);
  comprobar('En grupos de 10', await js(`grupos.every((_, i) => delGrupo(i + 1).length <= 10) && document.querySelectorAll('.grupo').length === ${Math.ceil(N / 10)}`));
  await espera(8000);
  const [mem, procesos, navegadores] = await gasto();
  console.log(`      GASTO: ${gb(mem)} GB reservados (${Math.round(mem / 2 ** 20 / navegadores)} MB por sesion), ${procesos} procesos, ${gb(os.freemem())} GB libres, procesador en reposo ${await uso(6000)} %`);
  comprobar('Se muestran en miniatura', (await js('miniaturas')) || N < 20);
  await pantalla('todas');

  if (await js('miniaturas')) {
    // Pulsar una miniatura trae la ventana real y se puede usar.
    const id = await js(`document.querySelectorAll('.casilla')[2].dataset.id`);
    await clic('.casilla:nth-child(3) .hueco');
    await espera(1500);
    comprobar('Pulsar una miniatura la amplia', await js(`ampliada === '${id}'`));
    await pantalla('una');
    await clic('.ampliada .barra button');
    await espera(600);
    await clic(':nth-child(2 of .fila) .abrir');
    await espera(1500);
    comprobar('Elegirla en la lista tambien, y queda activa', await js(`ampliada === document.querySelectorAll('.fila')[1].dataset.id`) && (await delante()) !== app.pid);
    await js('ampliar(null)');
    await poner('ver-grupo', '2');
    await espera(1500);
    comprobar('El filtro muestra solo un grupo', await js(`document.querySelectorAll('.casilla').length === delGrupo(2).length`));
    await pantalla('grupo');
    await poner('ver-grupo', '');
  }

  // Al salir, todas vuelven a la pantalla.
  await clic('#ver-mosaico');
  await espera(2500);
  const pids = (await ps(`(Get-CimInstance Win32_Process -Filter "Name='brave.exe' or Name='chrome.exe' or Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(base)}*' -and $_.CommandLine -notlike '*--type=*' }).ProcessId`)).split(/\s+/);
  const marcos = (await ps(pids.map((p) => `$v = @([V]::Ver(${p})); if ($v.Count) { [V]::Marco($v[0]) } else { 'nada' }`).join('; '))).split(/\r?\n/);
  comprobar('Al salir del mosaico vuelven a la pantalla', marcos.length === abiertas && marcos.every((m) => Number(m.split(',')[0]) > -5000 && Number(m.split(',')[2]) > 400), marcos[0]);

  await clic('#ver-mosaico');
  await espera(1500);
  await clic('#cerrar-vistas');
  await espera(300);
  await clic('#aceptar');
  await hasta('Cerrar todas las cierra', `sesiones.length > 0 && sesiones.every((s) => !s.abierta)`, 60000);
});
