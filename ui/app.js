const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);

// Todos los tonos dan contraste suficiente con la letra blanca de la ficha.
// Sus nombres estan en `colores` de idiomas.js, en el mismo orden.
const COLORES = ['#2f6bd8', '#c93038', '#2a7a3c', '#7a4bc9', '#b9540a', '#0b7673', '#bd3079', '#8a6400', '#5f6570'];
const NAVEGADORES = { brave: 'Brave', chrome: 'Chrome', edge: 'Edge' };

let sesiones = [];
let instalados = [];
let elegida = null; // sesion sobre la que actua el menu
let conMosaico = false;
let ampliada = null; // id de la sesion que ocupa todo el mosaico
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
  $('vacio').textContent = t(sesiones.length ? 'sin_resultados' : 'sin_sesiones');
  if (foco) (fila(foco)?.querySelector(enMenu ? '.mas' : '.abrir') ?? $('buscar')).focus();
  pintarMosaico();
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
  if (s.abierta) detalle.append(' · ', nodo('span', 'abierta', t('abierta')));
  const nombre = nodo('span', 'nombre', s.nombre);
  nombre.title = s.nombre;
  textos.append(nombre, detalle);
  abrir.append(ficha, textos);
  abrir.onclick = () => abrirSesion(s);

  const mas = nodo('button', 'mas', '⋯');
  mas.ariaLabel = t('mas_opciones', s.nombre);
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

/* ---------- Mosaico ---------- */

function pintarMosaico() {
  if (!conMosaico) return;
  const abiertas = sesiones.filter((s) => s.abierta);
  if (!abiertas.some((s) => s.id === ampliada)) ampliada = null;
  // Solo se vuelve a crear si cambia algo visible, para no perder clics ni el foco.
  const firma = JSON.stringify([idioma, ampliada, abiertas.map((s) => [s.id, s.nombre, s.color])]);
  if ($('casillas').dataset.firma !== firma) {
    $('casillas').dataset.firma = firma;
    $('casillas').replaceChildren(...abiertas.map(crearCasilla));
  }
  $('mosaico-vacio').hidden = abiertas.length > 0;
  repartir();
}

function crearCasilla(s) {
  const casilla = nodo('div', 'casilla');
  casilla.dataset.id = s.id;
  casilla.classList.toggle('ampliada', s.id === ampliada);
  casilla.style.setProperty('--color', s.color);
  const barra = nodo('div', 'barra');
  const boton = (texto, etiqueta, accion) => {
    const b = nodo('button', '', texto);
    b.ariaLabel = b.title = etiqueta;
    b.onclick = accion;
    return b;
  };
  const alternar = () => ampliar(ampliada === s.id ? null : s.id);
  barra.ondblclick = (e) => e.target.closest('button') || alternar();
  barra.append(
    nodo('span', 'nombre', s.nombre),
    ampliada === s.id ? boton('❐', t('restaurar'), alternar) : boton('□', t('ampliar', s.nombre), alternar),
    boton('✕', t('cerrar_ventanas', s.nombre), () => ACCIONES.cerrar(s)),
  );
  casilla.append(barra, nodo('div', 'hueco', t('abriendo')));
  return casilla;
}

function ampliar(id) {
  ampliada = id;
  pintarMosaico();
}

/** Elige las columnas que dejan menos espacio vacio sin casillas demasiado estrechas y avisa a Rust. */
function repartir() {
  const area = $('casillas').getBoundingClientRect();
  const casillas = [...$('casillas').children];
  if (!area.width || !conMosaico) return;
  let mejor = 1, tamano = 0;
  for (let c = 1; c <= casillas.length; c++) {
    const ancho = area.width / c, alto = area.height / Math.ceil(casillas.length / c);
    const forma = ancho / alto;
    // A igual superficie, gana la forma mas parecida a 4:3.
    const valor = ancho * alto * (forma < 0.6 || forma > 2.6 ? 0.3 : 1) * (1 - Math.abs(Math.log(forma * 0.75)) / 100);
    if (valor > tamano) [mejor, tamano] = [c, valor];
  }
  $('casillas').style.gridTemplateColumns = `repeat(${mejor}, minmax(0, 1fr))`;
  const px = (n) => Math.round(n * devicePixelRatio);
  invoke('colocar_mosaico', {
    ampliada,
    casillas: casillas.map((c) => {
      const r = c.querySelector('.hueco').getBoundingClientRect();
      return { id: c.dataset.id, x: px(r.left), y: px(r.top), ancho: px(r.width), alto: px(r.height) };
    }),
  }).catch((e) => avisar(textoDeError(e)));
}

async function alternarMosaico() {
  conMosaico = !conMosaico;
  ampliada = null;
  $('ver-mosaico').textContent = t(conMosaico ? 'ver_lista' : 'ver_mosaico');
  document.body.classList.toggle('con-mosaico', conMosaico);
  $('mosaico').hidden = !conMosaico;
  await hacer(() => invoke('activar_mosaico', { activo: conMosaico }));
  pintarMosaico();
}

$('ver-mosaico').onclick = alternarMosaico;
new ResizeObserver(repartir).observe($('casillas'));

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
    avisar(textoDeError(e));
  } finally {
    await recargar().catch((e) => avisar(textoDeError(e)));
  }
}

const abrirSesion = (s, nuevaVentana = false) =>
  hacer(() => invoke('abrir_sesion', { id: s.id, nuevaVentana }));

async function borrar(s, accion) {
  // El estado pudo cambiar desde que se abrio el menu.
  await hacer(async () => {});
  if (sesiones.find((x) => x.id === s.id)?.abierta) {
    avisar(t('error_abierta', s.nombre));
    return;
  }
  if (await confirmar(t(`${accion}_titulo`, s.nombre), t(`${accion}_texto`), t(`${accion}_boton`))) {
    await hacer(() => invoke(`${accion}_sesion`, { id: s.id }));
  }
}

const ACCIONES = {
  ventana: (s) => abrirSesion(s, true),
  cerrar: (s) => hacer(() => invoke('cerrar_sesion', { id: s.id })),
  editar: (s) => abrirFormulario(s),
  duplicar: (s) => hacer(() => invoke('duplicar_sesion', { id: s.id, sufijo: t('copia') })),
  vaciar: (s) => borrar(s, 'vaciar'),
  eliminar: (s) => borrar(s, 'eliminar'),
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
  menu.querySelector('[data-accion="cerrar"]').hidden = !s.abierta;
  menu.showPopover();
  fila(s.id).querySelector('.mas').ariaExpanded = 'true';
  // Se mantiene dentro de la ventana; si no cabe debajo, se abre hacia arriba.
  const { offsetWidth: ancho, offsetHeight: alto } = menu;
  const y = r.bottom + alto + 4 > innerHeight ? Math.max(4, r.top - alto) : r.bottom;
  menu.style.left = `${Math.max(4, Math.min(r.left, $('lateral').clientWidth - ancho - 8))}px`;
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
    mover([...$('menu').querySelectorAll('button:not([hidden])')], paso);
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
    avisar(t('sin_navegadores'));
    return;
  }
  editando = s;
  const usados = sesiones.map((x) => x.color);
  const nombres = t('colores').split(',');
  const colores = COLORES.map((c, i) => [nombres[i], c]);
  const libre = (colores.find(([, c]) => !usados.includes(c)) ?? colores[sesiones.length % colores.length])[1];
  const color = s?.color ?? libre;
  if (!colores.some(([, c]) => c === color)) colores.push([t('color_actual'), color]);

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
  $('nota-navegador').textContent = s?.con_datos
    ? t('navegador_nota')
    : navegadores.length > 1 ? t('navegador_consejo', NAVEGADORES[navegadores[0]]) : '';
  $('titulo-formulario').textContent = t(s ? 'editar_sesion' : 'nueva_sesion');
  $('guardar').textContent = t(s ? 'guardar' : 'crear');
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
    $('error-formulario').textContent = textoDeError(error);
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
  if (document.querySelector('dialog[open], #menu:popover-open') || e.target.closest('footer')) return;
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

/* ---------- Idioma ---------- */

function cambiarIdioma(nuevo) {
  idioma = nuevo;
  localStorage.setItem('idioma', idioma);
  $('idioma').value = idioma;
  $('aviso').hidden = true;
  traducirPagina();
  $('ver-mosaico').textContent = t(conMosaico ? 'ver_lista' : 'ver_mosaico');
  pintar();
}
$('idioma').onchange = () => cambiarIdioma($('idioma').value);

/* ---------- Arranque ---------- */

(async () => {
  cambiarIdioma(idioma);
  await listen('sesion-cerrada', () => recargar());
  await listen('sesiones-cambiaron', () => recargar());
  // El boton de maximizar del propio navegador amplia su casilla, o la devuelve al mosaico.
  await listen('sesion-maximizada', (e) => ampliar(ampliada === e.payload ? null : e.payload));
  window.addEventListener('focus', () => recargar());
  instalados = await invoke('listar_navegadores');
  await recargar();
  if (!instalados.length) avisar(t('sin_navegadores'));
})().catch((e) => avisar(textoDeError(e)));
