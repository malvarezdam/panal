// Prueba la lista de sesiones en la app real.
// Uso: node pruebas/interfaz.mjs [carpeta para las capturas]
import fs from 'node:fs';
import path from 'node:path';
import { accion, app, base, captura, capturas, cdp, cerrarVentanas, clic, comprobar, delante, escribir, espera, hasta, idioma, js, nombres, pidDe, probar, ps, tecla, titulos } from './comun.mjs';

await probar(async () => {
  await hasta('Lista vacia explicada', `document.getElementById('vacio')?.hidden === false`);
  await captura('vacia');

  // Crear con teclado
  await tecla('n', 2);
  await clic('#guardar');
  comprobar('Exige un nombre', (await js(`document.getElementById('error-formulario').textContent`)).includes('nombre'));
  await clic('#navegadores [value=chrome]');
  await clic('#nombre');
  await escribir('Trabajo ñandú');
  comprobar('El error desaparece al escribir', (await js(`document.getElementById('error-formulario').textContent`)) === '');
  await captura('formulario');
  await tecla('Enter');
  await hasta('Crea con Enter', `document.querySelectorAll('.fila').length === 1`);

  // Crear una de Edge con el raton; el nombre lleva HTML para comprobar que se muestra como texto.
  await clic('#nueva');
  await escribir('<b>Personal</b>');
  await clic('#colores input:nth-child(2)');
  await clic('#navegadores [value=edge]');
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

  await idioma('en');
  comprobar('Cambia a ingles', await js(`document.getElementById('nueva').textContent === 'New' && document.documentElement.lang === 'en' && !/[áéíóúñ¿«]/.test([...document.querySelectorAll('[data-t]')].map((e) => e.textContent).join())`));
  await captura('ingles');
  await idioma('es');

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
  const pidEdge = await pidDe(personal);

  // Abrir con el raton
  await clic(':nth-child(1 of .fila) .abrir');
  await espera(4000);
  const pidChrome = await pidDe(trabajo);
  comprobar('Titulo de la ventana de Edge', (await titulos(pidEdge)).join() === '<b>Personal</b>', (await titulos(pidEdge)).join());
  comprobar('Titulo de la ventana de Chrome', (await titulos(pidChrome)).join() === 'Trabajo ñandú', (await titulos(pidChrome)).join());
  if (capturas) {
    for (const [nombre, pid] of [['chrome', pidChrome], ['edge', pidEdge]]) {
      (await ps(`[void][V]::SetProcessDPIAware(); $h = @([V]::Ver(${pid}))[0]; $r = New-Object V+R; [void][V]::GetWindowRect($h, [ref]$r)
$b = New-Object Drawing.Bitmap ($r.Ri - $r.L), ($r.B - $r.T); $g = [Drawing.Graphics]::FromImage($b); $d = $g.GetHdc(); [void][V]::PrintWindow($h, $d, 2); $g.ReleaseHdc($d)
$c = $b.Clone((New-Object Drawing.Rectangle 0, 0, ([Math]::Min(900, $b.Width)), 260), $b.PixelFormat); $c.Save('${path.join(capturas, `ui-ventana-${nombre}.png`)}')`));
    }
  }

  // Enfocar: la app esta delante, como cuando el usuario hace clic en ella.
  await ps(`[void][V]::Traer([V]::App(${app.pid}))`);
  await espera(500);
  if ((await delante()) === app.pid) {
    await clic(':nth-child(3 of .fila) .abrir');
    await espera(800);
    comprobar('Un clic pone delante la sesion abierta', (await delante()) === pidEdge);
    comprobar('Y no abre otra ventana', (await titulos(pidEdge)).length === 1);
  } else console.log('SIN COMPROBAR: Windows no dejo poner la app delante');

  await accion(3, 'ventana');
  await espera(2500);
  comprobar('Nueva ventana', (await titulos(pidEdge)).length === 2, (await titulos(pidEdge)).join(' | '));

  // Menu, tema claro y oscuro
  await clic(':nth-child(2 of .fila)', 'right');
  comprobar('Clic derecho abre el menu', await js(`document.getElementById('menu').matches(':popover-open')`));
  for (const tema of ['light', 'dark']) {
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tema }] });
    await captura(`menu-${tema}`);
  }
  await tecla('Escape');

  await accion(1, 'editar');
  comprobar('No deja cambiar de navegador con datos', await js(`document.querySelector('[name=navegador]').disabled && !document.getElementById('nota-navegador').hidden`));
  await clic('dialog[open] [data-cerrar]');

  // Borrado
  await accion(3, 'eliminar');
  await espera(300);
  comprobar('No elimina una sesion abierta', await js(`!document.getElementById('aviso').hidden && !document.getElementById('confirmar').open`));
  await captura('aviso');
  await cerrarVentanas(pidEdge);
  await cerrarVentanas(pidChrome);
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
});
