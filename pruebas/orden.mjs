// Prueba en la app real el orden de la lista, las notas y reabrir las ultimas. Abre dos ventanas del navegador.
// Uso: node pruebas/orden.mjs [carpeta para las capturas]
process.env.MULTISESION_ESTABLE = '4'; // segundos en vez de un minuto; se fija antes de arrancar la app
const { accion, app, captura, clic, comprobar, conectar, escribir, espera, hasta, idioma, js, otraCopia, probar, tecla } = await import('./comun.mjs');

const orden = () => js(`[...document.querySelectorAll('.grupo, .fila')].map((e) => e.matches('.grupo') ? 'G' + e.dataset.grupo : e.querySelector('.nombre').textContent).join(' ')`);
const es = async (que, esperado) => { await espera(400); const o = await orden(); comprobar(que, o === esperado, o); };
const cabe = () => js(`(() => { const d = document.querySelector('dialog[open]'); return d.scrollHeight <= d.clientHeight + 1 && d.scrollWidth <= d.clientWidth + 1; })()`);
const punto = (sel, y) => js(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { x: r.x + 90, y: r.y + r.height * ${y} }; })()`);
const fila = (n) => `[data-id="${n}"]`;
/** Arrastra con el raton de verdad; el navegador entrega el arrastre y aqui se sueltan sus datos. */
async function arrastrar(de, a, y, mirar) {
  const { cdp } = await import('./comun.mjs');
  const p = await punto(de, 0.5), q = await punto(a, y);
  await js(`window.dt = null; document.addEventListener('dragstart', (e) => (window.dt = e.dataTransfer), { once: true })`);
  await cdp('Input.setInterceptDrags', { enabled: true });
  const raton = (type, c) => cdp('Input.dispatchMouseEvent', { type, ...c, button: 'left', buttons: 1, clickCount: 1 });
  await raton('mousePressed', p);
  for (const d of [4, 10, 16]) await raton('mouseMoved', { x: p.x + d, y: p.y + 2 });
  await espera(200);
  comprobar('  empieza el arrastre', await js('Boolean(window.dt && arrastrada)'));
  const data = { items: [{ mimeType: 'text/plain', data: 'x' }], dragOperationsMask: 16 };
  for (const type of ['dragEnter', 'dragOver']) await cdp('Input.dispatchDragEvent', { type, ...q, data });
  await espera(100);
  if (mirar) await mirar();
  await cdp('Input.dispatchDragEvent', { type: 'drop', ...q, data });
  await raton('mouseReleased', q);
  await cdp('Input.setInterceptDrags', { enabled: false });
}

await probar(async () => {
  const ids = await js(`(async () => { const l = []; for (const [nombre, grupo] of [['A', 1], ['B', 1], ['C', 1], ['D', 2]]) l.push((await __TAURI__.core.invoke('crear_sesion', { datos: { nombre, grupo, color: '#2f6bd8', navegador: 'edge', url_inicial: 'https://example.com' } })).id); await recargar(); return l; })()`);
  const [A, B, C, D] = ids.map(fila);
  await es('Orden inicial', 'G1 A B C G2 D');
  comprobar('Sin haber usado ninguna no ofrece reabrir', await js(`document.getElementById('reabrir').hidden`));

  // Arrastrar
  await arrastrar(C, A, 0.2, async () => { comprobar('  marca donde caera', await js(`document.querySelector('.fila.delante')?.dataset.id === '${ids[0]}'`)); await captura('orden-arrastre'); });
  await es('Arrastrar encima de la primera', 'G1 C A B G2 D');
  await arrastrar(C, A, 0.8);
  await es('Arrastrar debajo de otra', 'G1 A C B G2 D');
  await arrastrar(A, D, 0.8);
  await es('Arrastrar a otro grupo', 'G1 C B G2 D A');
  await arrastrar(D, '.grupo[data-grupo="1"]', 0.5);
  await es('Soltar en la cabecera del grupo', 'G1 C B D G2 A');
  comprobar('Arrastrar no abre sesiones', await js('sesiones.every((s) => !s.abierta)'));
  comprobar('No quedan marcas', await js(`!document.querySelector('.delante, .detras, .dentro, .arrastrada')`));

  // Teclado
  await js(`document.querySelector('${D} .abrir').focus()`);
  await tecla('ArrowUp', 1);
  await es('Alt+arriba sube un puesto', 'G1 C D B G2 A');
  await tecla('ArrowDown', 1);
  await espera(300);
  await tecla('ArrowDown', 1);
  await es('Alt+abajo en el extremo pasa al otro grupo', 'G1 C B G2 D A');
  comprobar('Y conserva el foco', await js(`document.activeElement.closest('.fila')?.dataset.id === '${ids[3]}'`));
  await tecla('ArrowUp', 1);
  await es('Y vuelve', 'G1 C B D G2 A');

  // Notas
  await accion(1, 'editar');
  await clic('#nota');
  await escribir('ventas@tienda.com');
  comprobar('El formulario cabe sin barras', await cabe());
  await captura('orden-nota');
  await clic('#guardar');
  await hasta('La nota se ve en la lista', `document.querySelector('${C} .nota-fila')?.textContent === 'ventas@tienda.com'`);
  await clic('#buscar');
  await escribir('TIENDA');
  await es('Y sirve para buscar', 'G1 C');
  await tecla('Escape');
  await accion(1, 'editar');
  comprobar('Se conserva al volver a editar', (await js(`document.getElementById('nota').value`)) === 'ventas@tienda.com');
  await clic('dialog[open] [data-cerrar]');
  await js(`__TAURI__.core.invoke('guardar_plantilla', { datos: { nombre: 'P', color: '#2f6bd8', navegador: 'edge', url_inicial: null } }).then(recargar)`);
  await clic('#nueva');
  comprobar('Tambien cabe con plantillas', await cabe());
  await captura('orden-formulario');
  await clic('dialog[open] [data-cerrar]');

  // Reabrir
  await clic(`${C} .abrir`);
  await clic(`${A} .abrir`);
  await hasta('Abre dos', `sesiones.filter((s) => s.abierta).length === 2`, 15000);
  await espera(8000);
  comprobar('Con sesiones abiertas no lo ofrece', await js(`document.getElementById('reabrir').hidden`));
  await js(`Promise.all(sesiones.filter((s) => s.abierta).map((s) => __TAURI__.core.invoke('cerrar_sesion', { id: s.id })))`);
  await hasta('Al cerrarlas lo ofrece', `!document.getElementById('reabrir').hidden && document.getElementById('reabrir').textContent === 'Reabrir las 2 de la última vez'`, 20000);
  await captura('orden-reabrir');
  app.kill();
  await espera(1500);
  const nueva = otraCopia();
  await conectar();
  await hasta('Y tambien en el siguiente arranque', `typeof recientes === 'object' && recientes.length === 2 && !document.getElementById('reabrir').hidden`);
  await idioma('en');
  comprobar('En los dos idiomas', (await js(`document.getElementById('reabrir').textContent`)) === 'Reopen the 2 from last time');
  await clic('#reabrir');
  await hasta('Un clic abre las dos', `sesiones.filter((s) => s.abierta).map((s) => s.nombre).sort().join() === 'A,C' && document.getElementById('reabrir').hidden`, 30000);
  await hasta('Termina la tanda', 'tanda === null', 20000);
  nueva.kill();
});
