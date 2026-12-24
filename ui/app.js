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
let tamanos = {}; // bytes de cada sesion: { total, cache }
let ajustes = {}; // ver src-tauri/src/ajustes.rs

/* ---------- Lista ---------- */

async function recargar() {
  const nuevas = await invoke('listar_sesiones');
  // Redibujar sin cambios perderia un clic en curso: al pulsar en la app desde otra
  // ventana, esta recibe el foco (y recarga) entre que el boton baja y sube.
  const iguales = JSON.stringify(nuevas) === JSON.stringify(sesiones);
  sesiones = nuevas;
  if (!iguales || !$('lista').children.length) pintar();
  if (!iguales) medir();
}

/** Actualiza los tamanos sin redibujar la lista. */
async function medir() {
  try {
    tamanos = await invoke('medir_sesiones');
  } catch {
    return; // Es un dato secundario: la lista funciona igual sin el.
  }
  for (const f of $('lista').children) f.querySelector('.tamano').textContent = textoTamano(f.dataset.id);
}

function enBytes(n) {
  const [valor, unidad] = n >= 1e9 ? [n / 1e9, 'GB'] : [Math.max(1, n / 1e6), 'MB'];
  return `${valor.toLocaleString(idioma, { maximumFractionDigits: unidad === 'GB' ? 1 : 0 })} ${unidad}`;
}
const textoTamano = (id) => (tamanos[id]?.total ? ` · ${enBytes(tamanos[id].total)}` : '');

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
  pintarBandeja();
}

const fila = (id) => $('lista').querySelector(`[data-id="${id}"]`);

function nodo(etiqueta, clase, texto) {
  const n = document.createElement(etiqueta);
  n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

/** Un emoji puede estar formado por varios caracteres. */
const inicial = (nombre) => [...new Intl.Segmenter().segment(nombre)][0].segment.toUpperCase();

function crearFila(s) {
  const li = nodo('li', 'fila');
  li.dataset.id = s.id;

  const abrir = nodo('button', 'abrir');
  const ficha = nodo('span', 'ficha', inicial(s.nombre));
  ficha.style.setProperty('--color', s.color);
  ficha.ariaHidden = 'true';
  const textos = nodo('span', 'textos');
  const detalle = nodo('span', 'detalle', NAVEGADORES[s.navegador]);
  if (s.temporal) detalle.append(' · ', t('temporal'));
  detalle.append(nodo('span', 'tamano', textoTamano(s.id)));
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

/* ---------- Bandeja del sistema ---------- */

let firmaBandeja = '';
function pintarBandeja() {
  const linea = { id: 'linea', texto: '' };
  const recientes = sesiones.filter((s) => !s.temporal).sort((a, b) => (b.ultimo_uso ?? 0) - (a.ultimo_uso ?? 0)).slice(0, 8);
  const opciones = [
    { id: 'panel', texto: t('bandeja_panel') },
    { id: 'temporal', texto: t('bandeja_temporal') },
    linea,
    ...recientes.map((s) => ({ id: s.id, texto: s.nombre })),
    ...(recientes.length ? [linea] : []),
    { id: 'salir', texto: t('bandeja_salir') },
  ];
  const firma = JSON.stringify(opciones);
  if (firma === firmaBandeja) return;
  firmaBandeja = firma;
  invoke('actualizar_bandeja', { opciones }).catch((e) => avisar(textoDeError(e)));
}

/** Llega el id de una sesion o «temporal», desde la bandeja o un atajo; el panel puede estar oculto. */
async function desdeFuera({ payload }) {
  const s = sesiones.find((x) => x.id === payload);
  const bien = payload === 'temporal' ? await abrirTemporal() : s && (await abrirSesion(s));
  if (!bien) await invoke('mostrar_panel');
}

/* ---------- Acciones ---------- */

let reloj;
function avisar(mensaje, bien = false) {
  $('aviso').classList.toggle('bien', bien);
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

function abrirTemporal() {
  const navegador = navegadorTemporal();
  if (!navegador) {
    avisar(t('sin_navegadores'));
    return null;
  }
  let n = 1;
  while (sesiones.some((s) => s.nombre === `${t('temporal')} ${n}`)) n++;
  const datos = { nombre: `${t('temporal')} ${n}`, color: COLORES.at(-1), navegador, url_inicial: null };
  return hacer(() => invoke('abrir_temporal', { datos }));
}

/** Cada temporal empieza de cero, asi que por defecto se usa el que menos descarga al crearse. */
const navegadorTemporal = () => {
  const hay = instalados.map((i) => i.navegador);
  return [ajustes.navegador_temporal, 'chrome', 'edge', 'brave'].find((n) => hay.includes(n));
};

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
  conservar: (s) => abrirFormulario(s),
  editar: (s) => abrirFormulario(s),
  duplicar: (s) => hacer(() => invoke('duplicar_sesion', { id: s.id, sufijo: t('copia') })),
  cache: async (s) => {
    const antes = tamanos[s.id]?.cache ?? 0;
    const hecho = await hacer(() => invoke('limpiar_cache', { id: s.id }).then(() => true));
    await medir();
    if (hecho) avisar(t('cache_limpia', enBytes(antes)), true);
  },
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
  // Una temporal se borra sola al cerrarla: solo se puede guardar, o eliminar si quedo a medias.
  const ocultas = s.temporal
    ? ['editar', 'duplicar', 'cache', 'vaciar', ...(s.abierta ? ['eliminar'] : [])]
    : ['conservar'];
  if (!s.abierta) ocultas.push('cerrar');
  const cache = tamanos[s.id]?.cache;
  if (!cache) ocultas.push('cache');
  menu.querySelector('[data-accion="cache"]').textContent = t('menu_cache', enBytes(cache ?? 0));
  for (const b of menu.querySelectorAll('[data-accion]')) b.hidden = ocultas.includes(b.dataset.accion);
  menu.querySelector('hr:last-of-type').hidden = s.temporal && s.abierta;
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
    ? t(s.temporal ? 'conservar_nota' : 'navegador_nota')
    : navegadores.length > 1 ? t(`consejo_${navegadores[0]}`) : '';
  $('titulo-formulario').textContent = t(s?.temporal ? 'conservar_sesion' : s ? 'editar_sesion' : 'nueva_sesion');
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
      ? await invoke(editando.temporal ? 'conservar_sesion' : 'editar_sesion', { id: editando.id, datos })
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

/* ---------- Ajustes ---------- */

async function guardarAjustes(cambio) {
  const nuevos = { ...ajustes, ...cambio };
  await invoke('guardar_ajustes', { ajustes: nuevos });
  ajustes = nuevos;
}

/** Aplica un cambio del cuadro de ajustes y muestra ahi su error. */
async function ajustar(accion) {
  $('error-ajustes').textContent = '';
  try {
    await accion();
  } catch (e) {
    $('error-ajustes').textContent = textoDeError(e);
  }
  await pintarAjustes();
}

async function pintarAjustes() {
  $('inicio').checked = await invoke('inicia_con_windows');
  for (const b of $('ajustes').querySelectorAll('[data-atajo]')) {
    b.textContent = ajustes[b.dataset.atajo] ?? t('atajo_ninguno');
    b.classList.remove('grabando');
  }
  for (const b of $('ajustes').querySelectorAll('[data-quitar]')) b.disabled = !ajustes[b.dataset.quitar];
  $('navegador-temporal').replaceChildren(...instalados.map((i) => new Option(NAVEGADORES[i.navegador], i.navegador)));
  $('navegador-temporal').value = navegadorTemporal();
}

/** Reintenta los atajos: el programa que ocupaba uno pudo cerrarse. */
async function atajosOcupados() {
  const ocupados = await invoke('activar_atajos');
  return ocupados.length ? t('error_atajo_ocupado', ocupados.join(', ')) : '';
}

$('ver-ajustes').onclick = async () => {
  await pintarAjustes();
  $('error-ajustes').textContent = await atajosOcupados();
  $('ajustes').showModal();
};
$('cerrar-ajustes').onclick = () => $('ajustes').close();
$('inicio').onchange = (e) => ajustar(() => invoke('iniciar_con_windows', { activo: e.target.checked }));
$('navegador-temporal').onchange = (e) => ajustar(() => guardarAjustes({ navegador_temporal: e.target.value }));

for (const b of $('ajustes').querySelectorAll('[data-quitar]')) {
  b.onclick = () => ajustar(() => guardarAjustes({ [b.dataset.quitar]: null }));
}
for (const b of $('ajustes').querySelectorAll('[data-atajo]')) {
  const grabando = () => b.classList.contains('grabando');
  b.onclick = () => {
    b.classList.add('grabando');
    b.textContent = t('atajo_pulsa');
  };
  b.onblur = () => grabando() && pintarAjustes();
  b.onkeydown = (e) => {
    if (!grabando() || e.key === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Escape') {
      pintarAjustes();
      return;
    }
    // keyCode es el codigo de tecla de Windows, que no depende de los modificadores.
    const c = e.keyCode;
    const tecla = (c >= 65 && c <= 90) || (c >= 48 && c <= 57) ? String.fromCharCode(c) : c >= 112 && c <= 122 ? `F${c - 111}` : null;
    if (!tecla) return;
    const atajo = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', tecla].filter(Boolean).join('+');
    ajustar(async () => {
      await guardarAjustes({ [b.dataset.atajo]: atajo });
      $('error-ajustes').textContent = await atajosOcupados();
    });
  };
}

/* ---------- Teclado ---------- */

$('nueva').onclick = () => abrirFormulario();
$('temporal').onclick = abrirTemporal;
$('buscar').oninput = pintar;

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open], #menu:popover-open') || e.target.closest('footer')) return;
  const botones = [...$('lista').querySelectorAll('.abrir')];
  const enBuscar = document.activeElement === $('buscar');
  if (e.ctrlKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    if (e.shiftKey) abrirTemporal();
    else abrirFormulario();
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
  $('idioma').value = idioma;
  $('aviso').hidden = true;
  traducirPagina();
  $('ver-mosaico').textContent = t(conMosaico ? 'ver_lista' : 'ver_mosaico');
  pintar();
}
$('idioma').onchange = () => {
  cambiarIdioma($('idioma').value);
  guardarAjustes({ idioma }).catch((e) => avisar(textoDeError(e)));
};

/* ---------- Arranque ---------- */

(async () => {
  ajustes = await invoke('leer_ajustes');
  cambiarIdioma(TEXTOS[ajustes.idioma] ? ajustes.idioma : idioma);
  await listen('bandeja', desdeFuera);
  // Con el panel oculto las sesiones salen del mosaico; al mostrarlo vuelven.
  await listen('panel-visible', repartir);
  await listen('sesion-cerrada', () => recargar().then(medir));
  await listen('sesiones-cambiaron', () => recargar());
  // El boton de maximizar del propio navegador amplia su casilla, o la devuelve al mosaico.
  await listen('sesion-maximizada', (e) => ampliar(ampliada === e.payload ? null : e.payload));
  window.addEventListener('focus', () => recargar());
  instalados = await invoke('listar_navegadores');
  await recargar();
  if (!instalados.length) avisar(t('sin_navegadores'));
  const ocupados = await atajosOcupados();
  if (ocupados) avisar(ocupados);
})().catch((e) => avisar(textoDeError(e)));
