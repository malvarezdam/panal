// Prueba en la app real los enlaces pulsados en otros programas. Abre tres ventanas del navegador.
// Uso: node pruebas/enlaces.mjs [carpeta para las capturas]
// No cambia el navegador predeterminado: eso solo puede hacerlo el usuario en Windows.
import http from 'node:http';
import { app, captura, clic, comprobar, conectar, delante, escribir, espera, hasta, js, otraCopia, pidDe, probar, ps, tecla } from './comun.mjs';

const visitas = [];
const web = http.createServer((q, r) => {
  if (!q.url.startsWith('/favicon')) visitas.push(`${q.url} ${q.headers.cookie ?? 'nada'}`);
  if (q.url.startsWith('/entrar')) r.setHeader('Set-Cookie', 'cuenta=ana; Max-Age=86400');
  r.setHeader('Content-Type', 'text/html');
  r.end('<title>Prueba</title>');
}).listen(0, '127.0.0.1');
await new Promise((r) => web.once('listening', r));
const pagina = (p) => `http://127.0.0.1:${web.address().port}${p}`;
async function cumple(que, condicion, ms = 15000) {
  const t = Date.now();
  let bien;
  while (!(bien = await condicion()) && Date.now() - t < ms) await espera(150);
  comprobar(que, Boolean(bien));
}
const visible = `!document.getElementById('enlace').hidden`;
const oculto = `document.getElementById('enlace').hidden`;
const direccion = () => js(`document.getElementById('direccion').textContent`);
const texto = (id) => js(`document.getElementById('${id}').textContent`);
const panelVisible = async () => (await ps(`[V]::App(${app.pid}).ToInt64()`)) !== '0';

await probar(async () => {
  const ids = await js(`(async () => { const l = []; for (const nombre of ['Ana', 'Beto']) l.push((await __TAURI__.core.invoke('crear_sesion', { datos: { nombre, color: '#2f6bd8', navegador: 'chrome', url_inicial: '${pagina('/entrar')}?' + nombre } })).id); await recargar(); return l; })()`);
  comprobar('Sin enlace no hay aviso', await js(oculto));

  // Llega con el panel oculto
  await ps(`[void][V]::PostMessage([V]::App(${app.pid}), 0x10, [IntPtr]::Zero, [IntPtr]::Zero)`);
  await cumple('Panel oculto', async () => !(await panelVisible()));
  otraCopia(pagina('/uno?a=1&b=%22x%22#c'));
  await cumple('El enlace muestra el panel', panelVisible);
  await hasta('Y pide elegir sesion', visible);
  comprobar('Con su direccion completa', (await direccion()) === pagina('/uno?a=1&b=%22x%22#c'), await direccion());
  comprobar('No se abre solo', visitas.length === 0);
  await captura('enlace');
  await escribir('bet');
  await tecla('Enter');
  await cumple('Buscar y Enter lo abre ahi', () => visitas.some((v) => v.startsWith('/uno?a=1&b=%22x%22 ')));
  await hasta('El aviso desaparece', oculto);
  comprobar('Solo en esa sesion y sin su pagina inicial', (await js(`sesiones.filter((s) => s.abierta).map((s) => s.nombre).join()`)) === 'Beto' && visitas.length === 1, visitas.join(' | '));
  const beto = await pidDe(ids[1]);
  await js(`document.getElementById('buscar').value = ''; pintar()`);

  // Una sesion abierta lo recibe con su cuenta y pasa delante
  await js(`__TAURI__.core.invoke('abrir_sesion', { id: '${ids[1]}', nuevaVentana: false, pagina: '${pagina('/entrar')}' })`);
  await cumple('Entra en la cuenta', () => visitas.some((v) => v.startsWith('/entrar ')));
  otraCopia(pagina('/dos'));
  await hasta('Llega otro enlace', visible);
  await clic(':nth-child(2 of .fila) .abrir');
  await cumple('Se abre con la cuenta de esa sesion', () => visitas.includes('/dos cuenta=ana'));
  await cumple('Y su ventana queda delante', async () => (await delante()) === beto, 5000);

  // Descartar
  otraCopia(pagina('/tres'));
  await hasta('Un tercero', visible);
  otraCopia(pagina('/cuatro'));
  await hasta('El ultimo sustituye al anterior', `document.getElementById('direccion').textContent.endsWith('/cuatro')`);
  await js(`document.getElementById('buscar').focus()`);
  await escribir('ana');
  await tecla('Escape');
  comprobar('Escape limpia antes la busqueda', await js(visible));
  await tecla('Escape');
  comprobar('Y despues descarta el enlace', await js(oculto));
  otraCopia('file:///C:/Windows/win.ini');
  otraCopia('javascript:alert(1)');
  await espera(2000);
  comprobar('Ignora lo que no es una pagina web', await js(oculto));

  // Temporal
  otraCopia(pagina('/cinco'));
  await hasta('Llega uno para una temporal', visible);
  await clic('#temporal');
  await cumple('Se abre sin cuentas en una temporal', () => visitas.includes('/cinco nada'));
  await hasta('Y el aviso desaparece', oculto);
  comprobar('Los descartados no se abrieron', !visitas.some((v) => /tres|cuatro/.test(v)));

  // Registro como navegador
  const leer = () => ps(`$r = 'HKCU:\\Software'; $n = 'MultiSesion-Net-dev'; $c = (Get-ItemProperty "$r\\RegisteredApplications").$n
"$c|$((Get-ItemProperty "HKCU:\\$c\\URLAssociations" -ErrorAction SilentlyContinue).https)|$((Get-ItemProperty "$r\\Classes\\MultiSesionNet.Enlace.dev\\shell\\open\\command" -ErrorAction SilentlyContinue).'(default)')|$(Test-Path "$r\\Clients\\StartMenuInternet\\$n")"`);
  await clic('#ver-ajustes');
  await espera(500);
  comprobar('Empieza sin ofrecerse', !(await js(`document.getElementById('enlaces').checked`)));
  await clic('#enlaces');
  await espera(500);
  const [clave, tipo, orden] = (await leer()).split('|');
  comprobar('Se registra para https', clave.endsWith('MultiSesion-Net-dev\\Capabilities') && tipo === 'MultiSesionNet.Enlace.dev', tipo);
  comprobar('Con el programa y el enlace entre comillas', /^".+multisesion-net\.exe" "%1"$/.test(orden), orden);
  comprobar('Explica el paso que falta', (await texto('nota-enlaces')).includes('Falta un paso') && (await js(`document.getElementById('elegir-en-windows').checkVisibility()`)));
  await js(`document.getElementById('elegir-en-windows').scrollIntoView({ block: 'center' })`);
  await captura('enlaces-ajustes');
  await clic('#enlaces');
  await espera(500);
  comprobar('Al desactivarlo no deja rastro', (await leer()) === '|||False', await leer());

  // Con la app cerrada, el enlace la arranca
  app.kill();
  await espera(1500);
  const nueva = otraCopia(pagina('/seis'));
  await conectar();
  await hasta('Con la app cerrada, el enlace la abre y espera', `typeof enlace === 'string' && enlace.endsWith('/seis') && !document.getElementById('enlace').hidden`);
  nueva.kill();
});
