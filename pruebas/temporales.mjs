// Prueba en la app real las sesiones temporales, la bandeja, los atajos y el inicio con Windows.
// Uso: node pruebas/temporales.mjs [carpeta para las capturas]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { accion, app, base, captura, cerrarVentanas, clic, comprobar, delante, escribir, espera, hasta, idioma, js, nombres, otraCopia, pidDe, probar, ps, tecla, titulos } from './comun.mjs';

// Pagina que «inicia sesion» con una cookie y anota las que recibe.
const visitas = [];
const web = http.createServer((q, r) => {
  if (!q.url.startsWith('/favicon')) visitas.push(`${q.url} ${q.headers.cookie ?? 'nada'}`);
  if (q.url.startsWith('/entrar')) r.setHeader('Set-Cookie', 'cuenta=ana; Max-Age=86400');
  r.end('<title>Prueba</title>');
}).listen(0, '127.0.0.1');
await new Promise((r) => web.once('listening', r));
const pagina = (p) => `http://127.0.0.1:${web.address().port}${p}`;

async function cumple(que, condicion, ms = 10000) {
  const t = Date.now();
  let bien;
  while (!(bien = await condicion()) && Date.now() - t < ms) await espera(200);
  comprobar(que, Boolean(bien));
}
/** Cierra la sesion como el usuario: cuando ya tiene ventana. */
async function cerrarSesion(id) {
  const pid = await pidDe(id);
  for (let i = 0; i < 75 && !(await titulos(pid)).length; i++) await espera(200);
  await espera(500);
  await cerrarVentanas(pid);
}
const carpetas = (g) => (fs.existsSync(path.join(base, g)) ? fs.readdirSync(path.join(base, g)) : []);
const panelVisible = async (pid = app.pid) => (await ps(`[V]::App(${pid}).ToInt64()`)) !== '0';
const filas = (n) => `document.querySelectorAll('.fila').length === ${n}`;
const abrirTemporal = (url) => js(`__TAURI__.core.invoke('abrir_temporal', { datos: { nombre: 'T', color: '#5f6570', navegador: 'chrome', url_inicial: '${url}' } }).then(async (s) => { await recargar(); return s.id; })`);
const cerrarPanel = () => ps(`[void][V]::PostMessage([V]::App(${app.pid}), 0x10, [IntPtr]::Zero, [IntPtr]::Zero)`);
const pulsarIcono = (boton) => ps(`[void][V]::PostMessage([V]::DeClase(${app.pid}, 'tray_icon_app'), 6002, [IntPtr]::Zero, [IntPtr]${boton})`);

await probar(async () => {
  // Aislamiento y borrado al cerrar
  const una = await abrirTemporal(pagina('/entrar'));
  await cumple('Una temporal abre su pagina', () => visitas.length > 0, 15000);
  const otra = await abrirTemporal(pagina('/mirar'));
  await cumple('Otra temporal no comparte su cuenta', () => visitas.includes('/mirar nada'), 15000);
  comprobar('Sus datos estan en temp', carpetas('temp').length === 2 && carpetas('sessions').length === 0);
  await clic(':nth-child(1 of .fila) .mas');
  comprobar('Menu de una temporal', (await js(`[...document.querySelectorAll('#menu button:not([hidden])')].map((b) => b.dataset.accion).join()`)) === 'ventana,cerrar,conservar');
  await captura('menu-temporal');
  await tecla('Escape');
  await cerrarSesion(otra);
  await hasta('Al cerrarla desaparece de la lista', filas(1), 20000);
  await cumple('Y del disco', () => carpetas('temp').join() === una && carpetas('papelera').length === 0);

  // Conservar con su cuenta
  await accion(1, 'conservar');
  await captura('conservar');
  await escribir('Guardada & fija');
  await js(`document.getElementById('url').select()`);
  await escribir(pagina('/volver'));
  await clic('#guardar');
  await hasta('Conservar la convierte en guardada', `document.querySelector('.fila .nombre')?.textContent === 'Guardada & fija' && !document.querySelector('.detalle').textContent.includes('Temporal')`);
  await cerrarSesion(una);
  await cumple('Al cerrarla pasa a sessions', () => carpetas('sessions').join() === una && carpetas('temp').length === 0, 20000);

  // Bandeja
  await cerrarPanel();
  await cumple('Cerrar el panel lo oculta', async () => !(await panelVisible()));
  comprobar('La app sigue activa', app.exitCode === null);
  await pulsarIcono(0x205);
  const menu = `[V]::DeClase(${app.pid}, '#32768')`;
  await cumple('Clic derecho en el icono abre el menu', async () => (await ps(`${menu}.ToInt64()`)) !== '0', 4000);
  const opciones = (await ps(`[V]::Menu(${menu}) | ForEach-Object { "[$_]" }`)).split(/\r?\n/);
  comprobar('Con sus opciones', opciones.join('') === '[Mostrar el panel][Nueva sesión temporal][][Guardada && fija][][Salir]', opciones.join(''));
  await ps(`foreach ($t in 0x28, 0x28, 0x28, 0x0D) { [void][V]::PostMessage(${menu}, 0x100, [IntPtr]$t, [IntPtr]::Zero); Start-Sleep -m 80 }`);
  await cumple('Abre una sesion desde la bandeja y conserva su cuenta', () => visitas.includes('/volver cuenta=ana'), 15000);
  comprobar('Sin mostrar el panel', !(await panelVisible()));
  await pulsarIcono(0x202);
  await cumple('Clic en el icono muestra el panel', panelVisible);

  // Atajos
  await clic('#ver-ajustes');
  await espera(300);
  await captura('ajustes');
  const poner = async (cual, t) => { await clic(`[data-atajo=${cual}]`); await tecla(t, 1 | 2 | 8); await espera(300); };
  const atajo = (cual) => js(`document.querySelector('[data-atajo=${cual}]').textContent`);
  await poner('atajo_panel', 'F9');
  await poner('atajo_temporal', 'F10');
  comprobar('Cambia los atajos', (await atajo('atajo_panel')) === 'Ctrl+Alt+Shift+F9' && (await atajo('atajo_temporal')) === 'Ctrl+Alt+Shift+F10', await atajo('atajo_panel'));
  await ps(`[V]::RegisterHotKey([IntPtr]::Zero, 9, 7, 0x76)`);
  await poner('atajo_panel', 'F7');
  comprobar('Avisa si esta ocupado y deja el anterior', (await js(`document.getElementById('error-ajustes').textContent`)).includes('F7') && (await atajo('atajo_panel')) === 'Ctrl+Alt+Shift+F9');
  await captura('atajo-ocupado');
  await ps(`[V]::UnregisterHotKey([IntPtr]::Zero, 9)`);
  await clic('[data-atajo=atajo_panel]');
  await tecla('Escape');
  comprobar('Escape cancela sin cerrar los ajustes', (await js(`document.getElementById('ajustes').open`)) && (await atajo('atajo_panel')) === 'Ctrl+Alt+Shift+F9');

  // Inicio con Windows
  const inicio = () => ps(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').'MultiSesion-Net (dev)'`);
  comprobar('Inicio con Windows desactivado', (await inicio()) === '' && !(await js(`document.getElementById('inicio').checked`)));
  await clic('#inicio');
  await espera(300);
  comprobar('Se activa', (await inicio()).endsWith('multisesion-net.exe" --oculta'), await inicio());
  await clic('#inicio');
  await espera(300);
  comprobar('Se desactiva', (await inicio()) === '' && !(await js(`document.getElementById('inicio').checked`)));
  await clic('#cerrar-ajustes');
  await idioma('en');
  await clic('#ver-ajustes');
  await espera(300);
  await captura('ajustes-ingles');
  await clic('#cerrar-ajustes');

  await cerrarPanel();
  await cumple('Panel oculto otra vez', async () => !(await panelVisible()));
  await ps(`[V]::Teclas(0x11, 0x12, 0x10, 0x79)`);
  await hasta('El atajo crea una temporal', filas(2));
  comprobar('Con el panel oculto y en el idioma elegido', !(await panelVisible()) && (await nombres()).endsWith('|Temporary 1'), await nombres());
  await espera(3000);
  await ps(`[V]::Teclas(0x11, 0x12, 0x10, 0x78)`);
  await cumple('El atajo muestra el panel delante', async () => (await panelVisible()) && (await delante()) === app.pid);

  // Mosaico: al ocultar el panel las sesiones quedan sueltas, y al mostrarlo vuelven
  const temporal = await js(`sesiones.find((s) => s.temporal).id`);
  const pid = await pidDe(temporal);
  const suelta = async () => (await ps(`$h = @([V]::Ver(${pid}))[0]; [V]::GetWindow($h, 4) -eq [IntPtr]::Zero`)) === 'True';
  await clic('#ver-mosaico');
  await cumple('Entra en el mosaico', async () => !(await suelta()));
  await cerrarPanel();
  await cumple('Al ocultar el panel queda suelta', async () => !(await panelVisible()) && (await suelta()));
  await espera(1500);
  comprobar('Y sigue suelta', await suelta());
  await otraCopia();
  await cumple('Abrir otra copia muestra el panel', panelVisible);
  await cumple('Y vuelve al mosaico', async () => !(await suelta()));

  // Corte: mueren la app y el navegador; el siguiente arranque borra la temporal
  app.kill();
  await ps(`Stop-Process -Id ${pid} -Force`);
  await espera(1500);
  comprobar('Tras un corte queda la carpeta', carpetas('temp').join() === temporal);
  const nueva = otraCopia('--oculta');
  await cumple('El siguiente arranque la borra', () => carpetas('temp').length === 0 && carpetas('papelera').length === 0);
  await espera(2000);
  comprobar('Arranca oculta', nueva.exitCode === null && !(await panelVisible(nueva.pid)));
  comprobar('Recuerda los ajustes y la sesion guardada', JSON.parse(fs.readFileSync(path.join(base, 'ajustes.json'))).idioma === 'en' && JSON.parse(fs.readFileSync(path.join(base, 'sessions.json'))).sesiones.map((s) => s.id).join() === una);
  nueva.kill();
});
