const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);

// Todos los tonos dan contraste suficiente con la letra blanca de la ficha.
const COLORES = {
  Azul: '#2f6bd8', Rojo: '#c93038', Verde: '#2a7a3c', Violeta: '#7a4bc9', Naranja: '#b9540a',
  Turquesa: '#0b7673', Rosa: '#bd3079', Mostaza: '#8a6400', Gris: '#5f6570',
};
const NAVEGADORES = { chrome: 'Chrome', edge: 'Edge' };

let sesiones = [];
let instalados = [];
let elegida = null; // sesion sobre la que actua el menu
let editando = null; // sesion del formulario; null si es nueva

/* ---------- Lista ---------- */

async function recargar() {
  const nuevas = await invoke('listar_sesiones');
  // Redibujar sin cambios perderia un clic en curso: al pulsar en la app desde otra
  // ventana, esta recibe el foco (y recarga) entre que el boton baja y sube.
  const iguales = JSON.stringify(nuevas) === JSON.stringify(sesiones);
  sesiones = nuevas;
  if (!iguales || !$('lista').children.length) pintar();
}

const sinTildes = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function pintar() {
  // Se conserva el foco: la lista se vuelve a crear en cada cambio.
  const foco = document.activeElement?.closest('.fila')?.dataset.id;
  const enMenu = document.activeElement?.classList.contains('mas');
  const filtro = sinTildes($('buscar').value.trim());
  const visibles = sesiones.filter((s) => sinTildes(s.nombre).includes(filtro));

  $('lista').replaceChildren(...visibles.map(crearFila));
  $('vacio').hidden = visibles.length > 0;
  $('vacio').textContent = sesiones.length
    ? 'Ninguna sesión tiene ese nombre.'
    : 'Aún no hay sesiones. Pulsa «Nueva» para crear la primera.';
  if (foco) (fila(foco)?.querySelector(enMenu ? '.mas' : '.abrir') ?? $('buscar')).focus();
}

const fila = (id) => $('lista').querySelector(`[data-id="${id}"]`);

function nodo(etiqueta, clase, texto) {
  const n = document.createElement(etiqueta);
  n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

function crearFila(s) {
  const li = nodo('li', 'fila');
  li.dataset.id = s.id;

  const abrir = nodo('button', 'abrir');
  const ficha = nodo('span', 'ficha', [...s.nombre][0].toUpperCase());
  ficha.style.setProperty('--color', s.color);
  ficha.ariaHidden = 'true';
  const textos = nodo('span', 'textos');
  const detalle = nodo('span', 'detalle', NAVEGADORES[s.navegador]);
  if (s.abierta) detalle.append(' · ', nodo('span', 'abierta', 'Abierta'));
  const nombre = nodo('span', 'nombre', s.nombre);
  nombre.title = s.nombre;
  textos.append(nombre, detalle);
  abrir.append(ficha, textos);
  abrir.onclick = () => abrirSesion(s);

  const mas = nodo('button', 'mas', '⋯');
  mas.ariaLabel = `Más opciones de ${s.nombre}`;
  mas.ariaHasPopup = 'menu';
  mas.onclick = () => abrirMenu(s, mas.getBoundingClientRect());

  li.oncontextmenu = (e) => {
    e.preventDefault();
    // Con la tecla de menu no hay posicion de raton: se usa la del boton.
    abrirMenu(s, e.button === 2 ? new DOMRect(e.clientX, e.clientY) : mas.getBoundingClientRect());
  };
  li.append(abrir, mas);
  return li;
}

/* ---------- Acciones ---------- */

let reloj;
function avisar(mensaje) {
  $('aviso').textContent = mensaje;
  $('aviso').hidden = false;
  clearTimeout(reloj);
  reloj = setTimeout(() => ($('aviso').hidden = true), 7000);
}

/** Ejecuta una accion, muestra su error si falla y actualiza la lista. */
async function hacer(accion) {
  $('aviso').hidden = true;
  try {
    return await accion();
  } catch (e) {
    avisar(String(e));
  } finally {
    await recargar().catch((e) => avisar(String(e)));
  }
}

const abrirSesion = (s, nuevaVentana = false) =>
  hacer(() => invoke('abrir_sesion', { id: s.id, nuevaVentana }));

async function borrar(s, { comando, titulo, texto, boton }) {
  // El estado pudo cambiar desde que se abrio el menu.
  await hacer(async () => {});
  if (sesiones.find((x) => x.id === s.id)?.abierta) {
    avisar(`Cierra la sesión «${s.nombre}» antes de borrar sus datos.`);
    return;
  }
  if (await confirmar(titulo, texto, boton)) await hacer(() => invoke(comando, { id: s.id }));
}

const ACCIONES = {
  ventana: (s) => abrirSesion(s, true),
  editar: (s) => abrirFormulario(s),
  duplicar: (s) => hacer(() => invoke('duplicar_sesion', { id: s.id })),
  vaciar: (s) => borrar(s, {
    comando: 'vaciar_sesion',
    titulo: `¿Vaciar «${s.nombre}»?`,
    texto: 'Se borrarán sus cuentas iniciadas, cookies, historial, contraseñas y extensiones. La sesión seguirá en la lista. No se puede deshacer.',
    boton: 'Vaciar datos',
  }),
  eliminar: (s) => borrar(s, {
    comando: 'eliminar_sesion',
    titulo: `¿Eliminar «${s.nombre}»?`,
    texto: 'Se borrarán la sesión y todos sus datos: cuentas iniciadas, historial, contraseñas y extensiones. No se puede deshacer.',
    boton: 'Eliminar',
  }),
};

function confirmar(titulo, texto, boton) {
  const d = $('confirmar');
  $('titulo-confirmar').textContent = titulo;
  $('texto-confirmar').textContent = texto;
  $('aceptar').textContent = boton;
  d.returnValue = 'no';
  d.showModal();
  return new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'si'), { once: true }));
}

/* ---------- Menu ---------- */

function abrirMenu(s, r) {
  const menu = $('menu');
  elegida = s;
  menu.showPopover();
  fila(s.id).querySelector('.mas').ariaExpanded = 'true';
  // Se mantiene dentro de la ventana; si no cabe debajo, se abre hacia arriba.
  const { offsetWidth: ancho, offsetHeight: alto } = menu;
  const y = r.bottom + alto + 4 > innerHeight ? Math.max(4, r.top - alto) : r.bottom;
  menu.style.left = `${Math.max(4, Math.min(r.left, innerWidth - ancho - 8))}px`;
  menu.style.top = `${y}px`;
  menu.querySelector('button').focus();
}

$('menu').addEventListener('toggle', (e) => {
  if (e.newState === 'closed') {
    document.querySelectorAll('.mas[aria-expanded]').forEach((b) => b.removeAttribute('aria-expanded'));
  }
});
$('menu').onclick = (e) => {
  const accion = e.target.dataset.accion;
  if (!accion) return;
  $('menu').hidePopover();
  fila(elegida.id)?.querySelector('.abrir').focus();
  ACCIONES[accion](elegida);
};
$('menu').onkeydown = (e) => {
  const paso = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (paso) {
    e.preventDefault();
    mover([...$('menu').querySelectorAll('button')], paso);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    $('menu').hidePopover();
  }
};

/** Mueve el foco dentro de un grupo, dando la vuelta en los extremos. */
function mover(botones, paso) {
  const i = botones.indexOf(document.activeElement);
  botones.at((i + paso) % botones.length)?.focus();
}

/* ---------- Formulario ---------- */

function opcion(grupo, valor, etiqueta) {
  const radio = document.createElement('input');
  Object.assign(radio, { type: 'radio', name: grupo, value: valor });
  radio.ariaLabel = etiqueta;
  return radio;
}

function abrirFormulario(s = null) {
  const navegadores = instalados.map((i) => i.navegador);
  if (s && !navegadores.includes(s.navegador)) navegadores.push(s.navegador);
  if (!navegadores.length) {
    avisar('No se encontró Chrome ni Edge. Instala uno para crear sesiones.');
    return;
  }
  editando = s;
  const usados = sesiones.map((x) => x.color);
  const colores = Object.entries(COLORES);
  const libre = (colores.find(([, c]) => !usados.includes(c)) ?? colores[sesiones.length % colores.length])[1];
  const color = s?.color ?? libre;
  if (!colores.some(([, c]) => c === color)) colores.push(['Actual', color]);

  $('colores').replaceChildren(...colores.map(([nombre, valor]) => {
    const radio = opcion('color', valor, nombre);
    radio.title = nombre;
    radio.style.setProperty('--color', valor);
    radio.checked = valor === color;
    return radio;
  }));
  const actual = s?.navegador ?? navegadores[0];
  $('navegadores').replaceChildren(...navegadores.map((n) => {
    const label = document.createElement('label');
    const radio = opcion('navegador', n, NAVEGADORES[n]);
    radio.checked = n === actual;
    radio.disabled = Boolean(s?.con_datos);
    label.append(radio, NAVEGADORES[n]);
    return label;
  }));
  $('nota-navegador').hidden = !s?.con_datos;
  $('titulo-formulario').textContent = s ? 'Editar sesión' : 'Nueva sesión';
  $('guardar').textContent = s ? 'Guardar' : 'Crear';
  $('nombre').value = s?.nombre ?? '';
  $('url').value = s?.url_inicial ?? '';
  $('error-formulario').textContent = '';
  $('formulario').showModal();
  $('nombre').select();
}

$('formulario').querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  const marcado = (n) => $('formulario').querySelector(`[name="${n}"]:checked`).value;
  const datos = {
    nombre: $('nombre').value,
    color: marcado('color'),
    navegador: marcado('navegador'),
    url_inicial: $('url').value,
  };
  $('guardar').disabled = true;
  try {
    const s = editando
      ? await invoke('editar_sesion', { id: editando.id, datos })
      : await invoke('crear_sesion', { datos });
    $('formulario').close();
    $('buscar').value = '';
    await recargar();
    fila(s.id)?.querySelector('.abrir').focus();
  } catch (error) {
    $('error-formulario').textContent = String(error);
    // Vuelve al campo que hay que corregir.
    $(datos.nombre.trim() ? 'url' : 'nombre').select();
  } finally {
    $('guardar').disabled = false;
  }
};
$('formulario').oninput = () => ($('error-formulario').textContent = '');
$('formulario').querySelector('[data-cerrar]').onclick = () => $('formulario').close();

/* ---------- Teclado ---------- */

$('nueva').onclick = () => abrirFormulario();
$('buscar').oninput = pintar;

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open], #menu:popover-open')) return;
  const botones = [...$('lista').querySelectorAll('.abrir')];
  const enBuscar = document.activeElement === $('buscar');
  if (e.ctrlKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    abrirFormulario();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const i = botones.indexOf(document.activeElement);
    if (e.key === 'ArrowUp' && i <= 0) $('buscar').focus();
    else mover(botones, e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter' && enBuscar) {
    e.preventDefault();
    botones[0]?.click();
  } else if (e.key === 'Escape') {
    $('buscar').value = '';
    pintar();
    $('buscar').focus();
  } else if (!enBuscar && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    // Escribir en cualquier parte busca: la tecla llega al cuadro ya enfocado.
    $('buscar').focus();
  }
});

// Sin el menu propio del navegador, salvo para copiar y pegar en los cuadros de texto.
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('input')) e.preventDefault();
});

/* ---------- Arranque ---------- */

(async () => {
  await listen('sesion-cerrada', () => recargar());
  window.addEventListener('focus', () => recargar());
  instalados = await invoke('listar_navegadores');
  await recargar();
  if (!instalados.length) avisar('No se encontró Chrome ni Edge. Instala uno para usar las sesiones.');
})().catch((e) => avisar(String(e)));
