// Prueba las plantillas en la app real. Abre dos ventanas del navegador.
// Uso: node pruebas/plantillas.mjs [carpeta para las capturas]
import { accion, captura, clic, comprobar, escribir, espera, hasta, js, probar, tecla } from './comun.mjs';

const texto = (id) => js(`document.getElementById('${id}').textContent`);
const valor = (id) => js(`document.getElementById('${id}').value`);
const visible = (id) => js(`document.getElementById('${id}').checkVisibility()`);
const abierto = (id) => js(`document.getElementById('${id}').open`);
const elegir = (id, v) => js(`(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const cancelar = () => clic('dialog[open] [data-cerrar]');
const cabe = () => js(`(() => { const d = document.querySelector('dialog[open]'); return d.scrollHeight <= d.clientHeight + 1 && d.scrollWidth <= d.clientWidth + 1; })()`);
const marcados = () => js(`[...document.querySelectorAll('#formulario :checked')].filter((e) => e.type === 'radio').map((e) => e.value).join()`);
const plantillas = () => js(`plantillas.map((p) => p.nombre).join('|')`);

await probar(async () => {
  await clic('#nueva');
  comprobar('Sin plantillas no se ofrece ninguna', !(await visible('plantilla')));
  await escribir('Correo');
  await clic('#colores input:nth-child(3)');
  await clic('#navegadores [value=edge]');
  await clic('#url');
  await escribir('example.com/correo');
  await clic('#guardar');
  await hasta('Crea la sesion de partida', `document.querySelectorAll('.fila').length === 1`);

  await accion(1, 'plantilla');
  comprobar('Propone el nombre de la sesion', (await valor('nombre-grupo')) === 'Correo', await valor('nombre-grupo'));
  comprobar('Explica que no copia las cuentas', (await texto('nota-nombrar')).includes('No incluye las cuentas'));
  await captura('plantilla-guardar');
  await js(`document.getElementById('nombre-grupo').select()`);
  await tecla('Backspace');
  await elegir('nombre-grupo', '');
  comprobar('Sin nombre no se puede guardar', await js(`document.getElementById('guardar-nombre').disabled`));
  await clic('#nombre-grupo');
  await escribir('Correo');
  await tecla('Enter');
  await hasta('Se guarda con Enter', `plantillas.length === 1 && !document.getElementById('aviso').hidden`);

  // Nueva sesion a partir de ella
  await clic('#nueva');
  const antes = await marcados();
  await elegir('plantilla', 'Correo');
  comprobar('Rellena color y navegador', (await marcados()) === '#2a7a3c,edge', `${antes} -> ${await marcados()}`);
  comprobar('Rellena la pagina', (await valor('url')) === 'https://example.com/correo');
  comprobar('No repite el nombre', (await valor('nombre')) === 'Correo 2', await valor('nombre'));
  comprobar('El cuadro cabe sin barras', await cabe());
  await captura('plantilla-nueva');
  await clic('#guardar');
  await hasta('Crea la sesion', `sesiones.length === 2 && sesiones[1].navegador === 'edge' && sesiones[1].color === '#2a7a3c' && sesiones[1].url_inicial === 'https://example.com/correo'`);
  await accion(1, 'editar');
  comprobar('Al editar no se ofrecen', !(await visible('plantilla')));
  await cancelar();

  // Reemplazar, sin distinguir mayusculas
  await accion(2, 'plantilla');
  await elegir('nombre-grupo', 'CORREO');
  comprobar('Avisa de que reemplaza', (await texto('nota-nombrar')).includes('reemplazará') && (await texto('guardar-nombre')) === 'Reemplazar');
  await clic('#guardar-nombre');
  await hasta('Reemplaza en vez de repetir', `plantillas.map((p) => p.nombre).join() === 'CORREO'`);

  // El mismo cuadro sirve para los grupos
  await clic('[data-grupo="1"] .mas');
  await clic('#menu-grupo [data-accion="nombrar"]');
  comprobar('Renombrar un grupo no habla de plantillas', (await texto('nota-nombrar')) === '' && (await texto('titulo-nombrar')) === 'Nombre del grupo');
  await escribir('Clientes');
  await tecla('Enter');
  await hasta('Renombra el grupo', `document.querySelector('.grupo .nombre-grupo').textContent === 'Clientes'`);
  comprobar('Y conserva las plantillas', (await plantillas()) === 'CORREO');

  // Varias
  await clic('#varias');
  await elegir('plantilla-varias', 'CORREO');
  comprobar('Varias toma sus valores', [await valor('nombre-varias'), await valor('navegador-varias'), await valor('url-varias')].join() === 'CORREO,edge,https://example.com/correo');
  await elegir('cantidad', '2');
  comprobar('El cuadro de varias cabe sin barras', await cabe());
  await captura('plantilla-varias');
  await elegir('origen', 'guardadas');
  comprobar('Con las guardadas no se ofrecen', !(await visible('plantilla-varias')) && !(await visible('nombre-varias')));
  await elegir('origen', 'nuevas');
  await elegir('cantidad', '2');
  await clic('#abrir-varias');
  await hasta('Abre dos iguales', `(() => { const n = sesiones.filter((s) => s.nombre.startsWith('CORREO ')); return n.length === 2 && n.every((s) => s.abierta && s.color === '#2a7a3c' && s.navegador === 'edge'); })()`, 40000);
  await hasta('Termina la tanda', `tanda === null`, 20000);
  // En el mosaico el lateral es mas estrecho
  comprobar('Pasa al mosaico', await js('conMosaico'));
  await clic('#varias');
  await captura('plantilla-varias-mosaico');
  await cancelar();

  // Quitarla desde ajustes
  await clic('#ver-ajustes');
  await espera(500);
  await captura('plantilla-ajustes');
  await clic('#plantillas button');
  await espera(200);
  await tecla('Enter');
  await espera(300);
  comprobar('Enter en la confirmacion la conserva', (await plantillas()) === 'CORREO' && !(await abierto('confirmar')));
  await clic('#plantillas button');
  await espera(200);
  await clic('#aceptar');
  await hasta('Se elimina y lo explica', `plantillas.length === 0 && document.getElementById('sin-plantillas').checkVisibility()`);
  comprobar('Sus sesiones siguen', (await js(`sesiones.map((s) => s.nombre).join('|')`)) === 'Correo|Correo 2|CORREO 1|CORREO 2', await js(`sesiones.map((s) => s.nombre).join('|')`));
});
