const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);

// Todos los tonos dan contraste suficiente con la letra blanca de la ficha.
// Sus nombres estan en `colores` de idiomas.js, en el mismo orden.
const COLORES = ['#2f6bd8', '#c93038', '#2a7a3c', '#7a4bc9', '#b9540a', '#0b7673', '#bd3079', '#8a6400', '#5f6570'];
const NAVEGADORES = { brave: 'Brave', chrome: 'Chrome', edge: 'Edge' };

const POR_GRUPO = 10;
const MAXIMO = 100;
/** Memoria aproximada de una sesion con una pagina. Brave, medido con pruebas/grupos.mjs; los otros, estimados. */
const MEMORIA = { brave: 0.4e9, chrome: 0.6e9, edge: 0.6e9 };
/** Cuantas se abren a la vez en una tanda; Rust regula el ritmo segun el equipo. */
const A_LA_VEZ = 2;
/** Memoria que no se toca: la misma que RESERVA_MINIMA en equipo.rs. */
const RESERVA = 2 * 2 ** 30;

let sesiones = [];
let grupos = []; // nombre de cada grupo; vacio si conserva el suyo
let recientes = []; // ids de las que se usaban juntas la ultima vez
let enlace = null; // direccion pulsada en otro programa, a la espera de sesion
let plantillas = []; // configuraciones guardadas para crear sesiones
let plegados = new Set(JSON.parse(localStorage.getItem('plegados') ?? '[]'));
let verGrupo = null; // grupo que muestra el mosaico; null si todos
let miniaturas = false; // el mosaico muestra copias reducidas en vez de las ventanas
let tanda = null; // apertura de varias en curso: { total, hechas, parar }
let instalados = [];
let elegida = null; // sesion sobre la que actua el menu
let elegido = null; // grupo sobre el que actua su menu
let conMosaico = false;
let ampliada = null; // id de la sesion que ocupa todo el mosaico
let editando = null; // sesion del formulario; null si es nueva
let tamanos = {}; // bytes de cada sesion: { total, cache }
let ajustes = {}; // ver src-tauri/src/ajustes.rs

/* ---------- Lista ---------- */

async function recargar() {
  const [nuevas, nombres, modelos, usadas] = await Promise.all(['sesiones', 'grupos', 'plantillas', 'recientes'].map((x) => invoke(`listar_${x}`)));
  // Redibujar sin cambios perderia un clic en curso: al pulsar en la app desde otra
  // ventana, esta recibe el foco (y recarga) entre que el boton baja y sube.
  const iguales = JSON.stringify([nuevas, nombres]) === JSON.stringify([sesiones, grupos]);
  sesiones = nuevas;
  grupos = nombres;
  plantillas = modelos;
  recientes = usadas;
  pintarReabrir();
  if (!iguales || !$('lista').children.length) pintar();
  if (!iguales) medir();
}

/** Actualiza los tamanos sin redibujar la lista. Recorre todos los archivos, asi que nunca hay dos a la vez. */
let midiendo = null, repetirMedida = false;
function medir() {
  // Durante una tanda cambiaria con cada sesion: se mide al final.
  if (tanda) return Promise.resolve();
  if (midiendo) repetirMedida = true;
  midiendo ??= (async () => {
    do {
      repetirMedida = false;
      try {
        tamanos = await invoke('medir_sesiones');
      } catch {
        break; // Es un dato secundario: la lista funciona igual sin el.
      }
      for (const f of $('lista').querySelectorAll('.fila')) f.querySelector('.tamano').textContent = textoTamano(f.dataset.id);
    } while (repetirMedida);
    midiendo = null;
  })();
  return midiendo;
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
  const visibles = sesiones.filter((s) => sinTildes(`${s.nombre}\n${s.nota}`).includes(filtro));

  const porGrupo = Map.groupBy(visibles, (s) => s.grupo);
  // Las temporales no tienen grupo (0) y van al final.
  const orden = [...porGrupo.keys()].sort((a, b) => (a || 99) - (b || 99));
  $('lista').replaceChildren(...orden.flatMap((g) => {
    const plegado = plegados.has(g) && !filtro;
    return [crearCabecera(g, plegado), ...(plegado ? [] : porGrupo.get(g).map(crearFila))];
  }));
  $('vacio').hidden = visibles.length > 0;
  $('vacio').textContent = t(sesiones.length ? 'sin_resultados' : 'sin_sesiones');
  if (foco) (fila(foco)?.querySelector(enMenu ? '.mas' : '.abrir') ?? $('buscar')).focus();
  pintarMosaico();
  pintarBandeja();
  pintarReabrir();
}

const nombreGrupo = (g) => (g ? grupos[g - 1] || t('grupo', g) : t('temporal'));
const delGrupo = (g) => sesiones.filter((s) => s.grupo === g);
/** Guardadas, en el orden de la lista. */
const guardadas = () => sesiones.filter((s) => !s.temporal).sort((a, b) => a.grupo - b.grupo);

function crearCabecera(g, plegado) {
  const li = nodo('li', 'grupo');
  li.dataset.grupo = g;
  const todas = delGrupo(g);
  const abiertas = todas.filter((s) => s.abierta).length;
  const plegar = nodo('button', 'plegar');
  plegar.ariaExpanded = String(!plegado);
  const nombre = nodo('span', 'nombre-grupo', nombreGrupo(g));
  plegar.append(nombre, nodo('span', 'cuenta', g ? `${todas.length}/${POR_GRUPO}` : todas.length));
  if (abiertas) plegar.append(nodo('span', 'abierta', `${abiertas} ${t('abiertas')}`));
  plegar.onclick = () => {
    if (!plegados.delete(g)) plegados.add(g);
    localStorage.setItem('plegados', JSON.stringify([...plegados]));
    pintar();
    $('lista').querySelector(`[data-grupo="${g}"] .plegar`)?.focus();
  };
  li.append(plegar);
  if (g) {
    const mas = nodo('button', 'mas', '⋯');
    mas.ariaLabel = t('mas_grupo', nombreGrupo(g));
    mas.ariaHasPopup = 'menu';
    mas.onclick = () => abrirMenuGrupo(g, mas);
    li.append(mas);
  }
  return li;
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
  if (s.nota) {
    const nota = nodo('span', 'nota-fila', s.nota);
    nota.title = s.nota;
    textos.append(nota);
  }
  abrir.append(ficha, textos);
  abrir.onclick = () => abrirSesion(s, false, enlace);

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
  hacerArrastrable(li, s);
  return li;
}

/* ---------- Reabrir las ultimas ---------- */

/** Solo se ofrece sin ninguna guardada abierta: con alguna, el usuario ya empezo a trabajar. */
function pintarReabrir() {
  $('reabrir').hidden = Boolean(tanda) || !recientes.length || guardadas().some((s) => s.abierta);
  $('reabrir').textContent = recientes.length === 1
    ? t('reabrir_una', sesiones.find((s) => s.id === recientes[0])?.nombre)
    : t('reabrir', recientes.length);
}
$('reabrir').onclick = () => abrirTanda(recientes.map((id) => sesiones.find((s) => s.id === id)).filter(Boolean));

/* ---------- Ordenar ---------- */

let arrastrada = null; // sesion que se esta arrastrando
const quitarMarcas = () => $('lista').querySelectorAll('.delante, .detras, .dentro').forEach((e) => e.classList.remove('delante', 'detras', 'dentro'));

function hacerArrastrable(li, s) {
  if (s.temporal) return;
  li.draggable = true;
  li.ondragstart = (e) => {
    arrastrada = s;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', s.nombre);
    li.classList.add('arrastrada');
  };
  li.ondragend = () => {
    arrastrada = null;
    li.classList.remove('arrastrada');
    quitarMarcas();
  };
}

/** Donde caeria la sesion: junto a otra, o al final del grupo si se suelta en su cabecera. */
function destino(e) {
  const li = e.target.closest('.fila, .grupo');
  if (!arrastrada || !li) return null;
  if (li.classList.contains('grupo')) {
    const grupo = Number(li.dataset.grupo);
    return grupo ? { li, marca: 'dentro', grupo, antes: null } : null;
  }
  const s = sesiones.find((x) => x.id === li.dataset.id);
  if (!s || s.temporal) return null;
  const r = li.getBoundingClientRect();
  if (e.clientY < r.top + r.height / 2) return { li, marca: 'delante', grupo: s.grupo, antes: s.id };
  const resto = delGrupo(s.grupo).filter((x) => x.id !== arrastrada.id || x.id === s.id);
  return { li, marca: 'detras', grupo: s.grupo, antes: resto[resto.indexOf(s) + 1]?.id ?? null };
}
$('lista').ondragover = (e) => {
  quitarMarcas();
  const d = destino(e);
  if (!d) return;
  e.preventDefault();
  d.li.classList.add(d.marca);
};
$('lista').ondragleave = (e) => $('lista').contains(e.relatedTarget) || quitarMarcas();
$('lista').ondrop = (e) => {
  const d = destino(e);
  if (!d) return;
  e.preventDefault();
  if (d.li.dataset.id !== arrastrada.id) moverSesion(arrastrada, d.grupo, d.antes);
};
const moverSesion = (s, grupo, antes) => hacer(() => invoke('mover_sesion', { id: s.id, grupo, antes }));

/** Alt+flecha: un puesto arriba o abajo; en el extremo, pasa al grupo vecino. */
async function moverConTeclado(id, paso) {
  const s = sesiones.find((x) => x.id === id);
  if (!s || s.temporal) return;
  const suyas = delGrupo(s.grupo), i = suyas.indexOf(s) + paso;
  if (suyas[i]) {
    await moverSesion(s, s.grupo, paso < 0 ? suyas[i].id : (suyas[i + 1]?.id ?? null));
  } else {
    const usados = [...new Set(guardadas().map((x) => x.grupo))];
    const vecino = usados[usados.indexOf(s.grupo) + paso];
    if (!vecino) return;
    await moverSesion(s, vecino, paso < 0 ? null : delGrupo(vecino)[0].id);
  }
  fila(id)?.querySelector('.abrir').focus();
}

/* ---------- Mosaico ---------- */

function pintarMosaico() {
  if (!conMosaico) return;
  const abiertas = sesiones.filter((s) => s.abierta);
  if (!abiertas.some((s) => s.grupo === verGrupo)) verGrupo = null;
  const vistas = abiertas.filter((s) => verGrupo === null || s.grupo === verGrupo);
  if (!vistas.some((s) => s.id === ampliada)) ampliada = null;
  pintarFiltro(abiertas);
  // Solo se vuelve a crear si cambia algo visible, para no perder clics ni el foco.
  const firma = JSON.stringify([idioma, ampliada, vistas.map((s) => [s.id, s.nombre, s.color])]);
  if ($('casillas').dataset.firma !== firma) {
    $('casillas').dataset.firma = firma;
    $('casillas').replaceChildren(...vistas.map(crearCasilla));
  }
  $('mosaico-vacio').hidden = abiertas.length > 0;
  repartir();
}

/** Elegir que grupo se ve solo tiene sentido si hay mas de uno abierto. */
function pintarFiltro(abiertas) {
  $('filtro').hidden = !conMosaico || !abiertas.length;
  const porGrupo = Map.groupBy(abiertas, (s) => s.grupo);
  const opciones = [...porGrupo].sort(([a], [b]) => (a || 99) - (b || 99)).map(([g, l]) => new Option(`${nombreGrupo(g)} (${l.length})`, g));
  $('ver-grupo').replaceChildren(new Option(t('todas', abiertas.length), ''), ...opciones);
  $('ver-grupo').value = verGrupo ?? '';
  $('ver-grupo').disabled = opciones.length < 2;
}
$('ver-grupo').onchange = (e) => {
  verGrupo = e.target.value === '' ? null : Number(e.target.value);
  ampliada = null;
  pintarMosaico();
};
$('cerrar-vistas').onclick = async () => {
  const vistas = sesiones.filter((s) => s.abierta && (verGrupo === null || s.grupo === verGrupo));
  if (await confirmar(t('cerrar_todas_titulo', vistas.length), t('cerrar_todas_texto'), t('cerrar_todas'))) cerrarTodas(vistas);
};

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
  const hueco = nodo('div', 'hueco', t('abriendo'));
  // Las ventanas reales tapan su hueco: solo recibe clics cuando muestra una miniatura.
  hueco.onclick = () => miniaturas && ampliada === null && ampliar(s.id);
  hueco.title = t('miniatura', s.nombre);
  casilla.append(barra, hueco);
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
  const mostradas = new Set(casillas.map((c) => c.dataset.id));
  const ocultas = sesiones.filter((s) => s.abierta && !mostradas.has(s.id));
  let mejor = 1, tamano = 0;
  for (let c = 1; c <= casillas.length; c++) {
    const ancho = area.width / c, alto = area.height / Math.ceil(casillas.length / c);
    const forma = ancho / alto;
    // A igual superficie, gana la forma mas parecida a 4:3.
    const valor = ancho * alto * (forma < 0.6 || forma > 2.6 ? 0.3 : 1) * (1 - Math.abs(Math.log(forma * 0.75)) / 100);
    if (valor > tamano) [mejor, tamano] = [c, valor];
  }
  $('casillas').style.gridTemplateColumns = `repeat(${mejor}, minmax(0, 1fr))`;
  // En una casilla menor que esto, la barra del navegador no dejaria ver la pagina.
  miniaturas = area.width / mejor < 380 || area.height / Math.ceil(casillas.length / mejor) < 260;
  $('casillas').classList.toggle('miniaturas', miniaturas);
  const px = (n) => Math.round(n * devicePixelRatio);
  invoke('colocar_mosaico', {
    ampliada,
    miniaturas,
    casillas: casillas.map((c) => {
      const r = c.querySelector('.hueco').getBoundingClientRect();
      return { id: c.dataset.id, x: px(r.left), y: px(r.top), ancho: px(r.width), alto: px(r.height) };
    }).concat(ocultas.map((s) => ({ id: s.id, x: 0, y: 0, ancho: 0, alto: 0 }))),
  }).catch((e) => avisar(textoDeError(e)));
}

async function alternarMosaico() {
  conMosaico = !conMosaico;
  ampliada = null;
  $('ver-mosaico').textContent = t(conMosaico ? 'ver_lista' : 'ver_mosaico');
  document.body.classList.toggle('con-mosaico', conMosaico);
  $('mosaico').hidden = !conMosaico;
  $('filtro').hidden = true;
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

async function abrirSesion(s, nuevaVentana = false, pagina = null) {
  const hecho = await hacer(() => invoke('abrir_sesion', { id: s.id, nuevaVentana, pagina }));
  if (hecho && pagina) soltarEnlace(pagina);
  if (conMosaico && hecho) {
    // Se muestra aunque el mosaico este en otro grupo o en miniatura.
    if (verGrupo !== null && s.grupo !== verGrupo) verGrupo = null;
    pintarMosaico();
    if (hecho === 'enfocada' && (miniaturas || ampliada)) ampliar(s.id);
  }
  return hecho;
}

/** Abre varias en el mosaico, de pocas en pocas. Se detiene si falta memoria. */
async function abrirTanda(lista, pagina = null) {
  if (tanda || !lista.length) return;
  const esta = (tanda = { total: lista.length, hechas: 0, parar: false });
  const cola = [...lista];
  let fallo = null;
  $('aviso').hidden = true;
  verGrupo = null;
  pintarTanda();
  try {
    if (!conMosaico && lista.length > 1) await alternarMosaico();
    await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
      while (cola.length && !esta.parar) {
        const s = cola.shift();
        try {
          await invoke('abrir_en_tanda', { id: s.id, pagina });
          esta.hechas++;
        } catch (e) {
          fallo = e;
          // Sin memoria, las siguientes tampoco cabrian.
          if (e?.codigo === 'memoria') esta.parar = true;
        }
        pintarTanda();
        await recargar().catch(() => {});
      }
    }));
  } finally {
    tanda = null;
    pintarTanda();
  }
  medir();
  const cuantas = esta.hechas === esta.total ? t('tanda_lista', esta.total) : t('tanda_parcial', `${esta.hechas}/${esta.total}`);
  avisar(fallo ? `${cuantas} ${textoDeError(fallo)}` : cuantas, !fallo);
}

function pintarTanda() {
  $('tanda').hidden = !tanda;
  pintarReabrir();
  if (tanda) $('tanda').querySelector('span').textContent = t('abriendo_tanda', `${Math.min(tanda.hechas + 1, tanda.total)}/${tanda.total}`);
}
$('tanda').querySelector('button').onclick = () => tanda && (tanda.parar = true);

const cerrarTodas = (lista) => {
  if (tanda) tanda.parar = true;
  return hacer(() => Promise.all(lista.filter((s) => s.abierta).map((s) => invoke('cerrar_sesion', { id: s.id }))));
};

const ACCIONES_GRUPO = {
  abrir: (g) => abrirTanda(delGrupo(g)),
  pagina: (g) => dialogoVarias(g),
  cerrar: (g) => cerrarTodas(delGrupo(g)),
  nombrar: (g) => {
    pedirNombre(t('nombre_grupo'), grupos[g - 1], t('grupo', g), (nombre) => invoke('nombrar_grupo', { grupo: g, nombre }));
  },
  eliminar: async (g) => {
    await hacer(async () => {});
    if (delGrupo(g).some((s) => s.abierta)) {
      avisar(t('error_grupo_abierto', nombreGrupo(g)));
      return;
    }
    if (!(await confirmar(t('eliminar_grupo_titulo', nombreGrupo(g)), t('eliminar_grupo_texto'), t('eliminar_boton')))) return;
    await hacer(async () => {
      for (const s of delGrupo(g)) await invoke('eliminar_sesion', { id: s.id });
      await invoke('nombrar_grupo', { grupo: g, nombre: '' });
    });
  },
};

/** Cuadro con un solo nombre, para un grupo o una plantilla. `alEscribir` ajusta la nota y el boton. */
let guardarNombre = null;
function pedirNombre(titulo, valor, ejemplo, guardar, alEscribir = () => {}) {
  guardarNombre = guardar;
  $('titulo-nombrar').textContent = titulo;
  $('nombre-grupo').value = valor;
  $('nombre-grupo').placeholder = ejemplo;
  $('nota-nombrar').textContent = '';
  $('guardar-nombre').textContent = t('guardar');
  $('guardar-nombre').disabled = false;
  $('nombre-grupo').oninput = () => {
    $('error-nombrar').textContent = '';
    alEscribir($('nombre-grupo').value.trim());
  };
  $('nombre-grupo').oninput();
  $('nombrar').showModal();
  $('nombre-grupo').select();
}
$('nombrar').querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await guardarNombre($('nombre-grupo').value);
    $('nombrar').close();
    await recargar();
  } catch (error) {
    $('error-nombrar').textContent = textoDeError(error);
  }
};

async function abrirTemporal(pagina = null) {
  const navegador = navegadorTemporal();
  if (!navegador) {
    avisar(t('sin_navegadores'));
    return null;
  }
  let n = 1;
  while (sesiones.some((s) => s.nombre === `${t('temporal')} ${n}`)) n++;
  const datos = { nombre: `${t('temporal')} ${n}`, color: COLORES.at(-1), navegador, url_inicial: pagina };
  const hecho = await hacer(() => invoke('abrir_temporal', { datos }));
  if (hecho && pagina) soltarEnlace(pagina);
  return hecho;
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
  plantilla: (s) => pedirNombre(t('nombre_plantilla'), s.nombre, '', async (nombre) => {
    await invoke('guardar_plantilla', { datos: { nombre, color: s.color, navegador: s.navegador, url_inicial: s.url_inicial } });
    avisar(t('plantilla_lista', nombre.trim()), true);
  }, (nombre) => {
    const existe = plantillas.some((p) => p.nombre.toLowerCase() === nombre.toLowerCase());
    $('nota-nombrar').textContent = t(existe ? 'plantilla_existe' : 'plantilla_nota');
    $('guardar-nombre').textContent = t(existe ? 'reemplazar' : 'guardar');
    $('guardar-nombre').disabled = !nombre;
  }),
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
    ? ['editar', 'duplicar', 'plantilla', 'cache', 'vaciar', ...(s.abierta ? ['eliminar'] : [])]
    : ['conservar'];
  if (!s.abierta) ocultas.push('cerrar');
  const cache = tamanos[s.id]?.cache;
  if (!cache) ocultas.push('cache');
  menu.querySelector('[data-accion="cache"]').textContent = t('menu_cache', enBytes(cache ?? 0));
  for (const b of menu.querySelectorAll('[data-accion]')) b.hidden = ocultas.includes(b.dataset.accion);
  menu.querySelector('hr:last-of-type').hidden = s.temporal && s.abierta;
  mostrarMenu(menu, r, fila(s.id).querySelector('.mas'));
}

function abrirMenuGrupo(g, mas) {
  elegido = g;
  const abiertas = delGrupo(g).filter((s) => s.abierta).length;
  $('menu-grupo').querySelector('[data-accion="cerrar"]').hidden = !abiertas;
  $('menu-grupo').querySelector('[data-accion="abrir"]').hidden = abiertas === delGrupo(g).length;
  mostrarMenu($('menu-grupo'), mas.getBoundingClientRect(), mas);
}

function mostrarMenu(menu, r, boton) {
  menu.showPopover();
  boton.ariaExpanded = 'true';
  // Se mantiene dentro de la ventana; si no cabe debajo, se abre hacia arriba.
  const { offsetWidth: ancho, offsetHeight: alto } = menu;
  const y = r.bottom + alto + 4 > innerHeight ? Math.max(4, r.top - alto) : r.bottom;
  menu.style.left = `${Math.max(4, Math.min(r.left, $('lateral').clientWidth - ancho - 8))}px`;
  menu.style.top = `${y}px`;
  menu.querySelector('button:not([hidden])').focus();
}

for (const menu of document.querySelectorAll('.menu')) {
  menu.addEventListener('toggle', (e) => {
    if (e.newState === 'closed') {
      document.querySelectorAll('.mas[aria-expanded]').forEach((b) => b.removeAttribute('aria-expanded'));
    }
  });
  menu.onkeydown = (e) => {
    const paso = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (paso) {
      e.preventDefault();
      mover([...menu.querySelectorAll('button:not([hidden])')], paso);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      menu.hidePopover();
    }
  };
}
$('menu').onclick = (e) => {
  const accion = e.target.dataset.accion;
  if (!accion) return;
  $('menu').hidePopover();
  fila(elegida.id)?.querySelector('.abrir').focus();
  ACCIONES[accion](elegida);
};
$('menu-grupo').onclick = (e) => {
  const accion = e.target.dataset.accion;
  if (!accion) return;
  $('menu-grupo').hidePopover();
  $('lista').querySelector(`[data-grupo="${elegido}"] .plegar`)?.focus();
  ACCIONES_GRUPO[accion](elegido);
};

/** Mueve el foco dentro de un grupo, dando la vuelta en los extremos. */
function mover(botones, paso) {
  const i = botones.indexOf(document.activeElement);
  botones.at((i + paso) % botones.length)?.focus();
}

/* ---------- Enlaces de otros programas ---------- */

/** Mientras hay un enlace, elegir una sesion lo abre en ella. */
function ponerEnlace(direccion) {
  enlace = direccion;
  $('enlace').hidden = !enlace;
  $('direccion').textContent = $('direccion').title = enlace ?? '';
}
/** Pudo llegar otro mientras se abria este. */
const soltarEnlace = (abierto) => enlace === abierto && ponerEnlace(null);
$('cancelar-enlace').onclick = () => {
  ponerEnlace(null);
  $('buscar').focus();
};

async function recogerEnlace() {
  const direccion = await invoke('tomar_enlace');
  if (!direccion) return;
  ponerEnlace(direccion);
  $('buscar').value = '';
  pintar();
  if (!document.querySelector('dialog[open]')) $('buscar').focus();
}

async function pintarEnlaces() {
  const { registrada, predeterminada } = await invoke('estado_enlaces');
  $('enlaces').checked = registrada;
  $('nota-enlaces').textContent = t(!registrada ? 'enlaces_nota' : predeterminada ? 'enlaces_listo' : 'enlaces_falta');
  $('elegir-en-windows').hidden = !registrada;
}
$('enlaces').onchange = (e) => ajustar(() => invoke('registrar_enlaces', { activo: e.target.checked }));
$('elegir-en-windows').onclick = () => ajustar(() => invoke('elegir_en_windows'));

/* ---------- Plantillas ---------- */

/** Rellena la lista de plantillas de un cuadro y la oculta si no hay ninguna. */
function ponerPlantillas(select) {
  select.replaceChildren(new Option(t('sin_plantilla'), ''), ...plantillas.map((p) => new Option(p.nombre, p.nombre)));
  select.parentElement.hidden = !plantillas.length;
}
const plantillaDe = (select) => plantillas.find((p) => p.nombre === select.value);

/** «Correo», «Correo 2», «Correo 3»… hasta dar con uno sin usar. */
function nombreLibre(base) {
  let nombre = base;
  for (let n = 2; sesiones.some((s) => s.nombre === nombre); n++) nombre = `${[...base].slice(0, 56).join('')} ${n}`;
  return nombre;
}

$('plantilla').onchange = () => {
  const p = plantillaDe($('plantilla'));
  $('nombre').value = p ? nombreLibre(p.nombre) : '';
  $('url').value = p?.url_inicial ?? '';
  // Si ese navegador ya no esta, se queda el que habia.
  for (const radio of $('formulario').querySelectorAll('[type="radio"]')) {
    if (radio.value === p?.[radio.name]) radio.checked = true;
  }
};
$('plantilla-varias').onchange = () => {
  const p = plantillaDe($('plantilla-varias'));
  $('nombre-varias').value = p ? [...p.nombre].slice(0, 55).join('') : t('sesion');
  $('url-varias').value = p?.url_inicial ?? '';
  if (instalados.some((i) => i.navegador === p?.navegador)) $('navegador-varias').value = p.navegador;
  ajustarVarias();
};

function pintarPlantillas() {
  $('sin-plantillas').hidden = plantillas.length > 0;
  $('plantillas').replaceChildren(...plantillas.map((p) => {
    const li = nodo('div', 'atajo');
    const quitar = nodo('button', '', '✕');
    quitar.title = quitar.ariaLabel = t('plantilla_quitar', p.nombre);
    quitar.onclick = async () => {
      if (!(await confirmar(t('plantilla_quitar_titulo', p.nombre), t('plantilla_quitar_texto'), t('eliminar_boton')))) return;
      await ajustar(async () => {
        await invoke('quitar_plantilla', { nombre: p.nombre });
        await recargar();
      });
    };
    const nombre = nodo('span', '', p.nombre);
    nombre.title = [p.nombre, NAVEGADORES[p.navegador], p.url_inicial].filter(Boolean).join(' · ');
    li.append(nombre, quitar);
    return li;
  }));
}

/* ---------- Formulario ---------- */

function opcion(grupo, valor, etiqueta) {
  const radio = document.createElement('input');
  Object.assign(radio, { type: 'radio', name: grupo, value: valor });
  radio.ariaLabel = etiqueta;
  return radio;
}

function nuevaSesion() {
  if (guardadas().length >= MAXIMO) avisar(t('error_lleno', 0));
  else abrirFormulario();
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
    : navegadores.length > 1 && (s || !plantillas.length) ? t(`consejo_${navegadores[0]}`) : '';
  $('titulo-formulario').textContent = t(s?.temporal ? 'conservar_sesion' : s ? 'editar_sesion' : 'nueva_sesion');
  $('guardar').textContent = t(s ? 'guardar' : 'crear');
  // Solo los grupos con sitio, y el suyo.
  const conSitio = grupos.map((_, i) => i + 1).filter((g) => g === s?.grupo || delGrupo(g).length < POR_GRUPO);
  $('grupo').replaceChildren(...conSitio.map((g) => new Option(`${nombreGrupo(g)} (${delGrupo(g).length}/${POR_GRUPO})`, g)));
  $('grupo').value = s?.grupo || conSitio[0];
  ponerPlantillas($('plantilla'));
  if (s) $('con-plantilla').hidden = true;
  $('nombre').value = s?.nombre ?? '';
  $('url').value = s?.url_inicial ?? '';
  $('nota').value = s?.nota ?? '';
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
    grupo: Number($('grupo').value) || null,
    nota: $('nota').value,
  };
  $('guardar').disabled = true;
  try {
    const s = editando
      ? await invoke(editando.temporal ? 'conservar_sesion' : 'editar_sesion', { id: editando.id, datos })
      : await invoke('crear_sesion', { datos });
    $('formulario').close();
    $('buscar').value = '';
    await recargar();
    if (plegados.delete(s.grupo)) pintar();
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
for (const b of document.querySelectorAll('dialog [data-cerrar]')) b.onclick = () => b.closest('dialog').close();

/* ---------- Abrir varias ---------- */

/** Sesiones que se pueden elegir segun el origen: «nuevas», «guardadas» o un grupo. */
function maximoVarias() {
  const o = $('origen').value;
  if (o === 'nuevas') return MAXIMO - guardadas().length;
  return o === 'guardadas' ? guardadas().length : delGrupo(Number(o)).length;
}

async function dialogoVarias(origen) {
  if (tanda) return;
  if (!instalados.length) {
    avisar(t('sin_navegadores'));
    return;
  }
  const total = guardadas().length;
  const usados = [...new Set(guardadas().map((s) => s.grupo))];
  $('origen').replaceChildren(
    ...(total < MAXIMO ? [new Option(t('nuevas'), 'nuevas')] : []),
    ...(total ? [new Option(t('guardadas', total), 'guardadas')] : []),
    ...usados.map((g) => new Option(`${nombreGrupo(g)} (${delGrupo(g).length})`, g)),
  );
  $('origen').selectedIndex = 0;
  if (origen) $('origen').value = origen;
  ponerPlantillas($('plantilla-varias'));
  $('nombre-varias').value = t('sesion');
  $('navegador-varias').replaceChildren(...instalados.map((i) => new Option(NAVEGADORES[i.navegador], i.navegador)));
  $('url-varias').value = '';
  $('cantidad').value = POR_GRUPO;
  $('error-varias').textContent = '';
  ajustarVarias(true);
  $('dialogo-varias').showModal();
  (origen ? $('url-varias') : $('cantidad')).select();
}

let libre = null;
function ajustarVarias(cambiaOrigen = false) {
  const nuevas = $('origen').value === 'nuevas', maximo = maximoVarias();
  if (cambiaOrigen) {
    $('cantidad').value = nuevas ? Math.min(POR_GRUPO, maximo) : maximo;
    invoke('leer_memoria').then((m) => { libre = Math.max(0, m.reserva - RESERVA); ajustarVarias(); }).catch(() => {});
  }
  $('cantidad').max = maximo;
  $('maximo').textContent = t('maximo', maximo);
  $('solo-nuevas').hidden = !nuevas;
  $('con-plantilla-varias').hidden = !nuevas || !plantillas.length;
  const n = Math.min(Math.trunc($('cantidad').valueAsNumber) || 0, maximo);
  $('abrir-varias').textContent = t('abrir_n', n);
  $('abrir-varias').disabled = n < 1;
  const elegidas = nuevas ? Array(n).fill({ navegador: $('navegador-varias').value }) : elegirGuardadas(n).filter((s) => !s.abierta);
  const pide = elegidas.reduce((suma, s) => suma + MEMORIA[s.navegador], 0);
  $('nota-memoria').textContent = pide ? `${t('memoria_pide', enBytes(pide))} ${libre !== null ? t('memoria_hay', Math.floor(libre / (pide / elegidas.length))) : ''}` : '';
  $('nota-memoria').classList.toggle('alerta', libre !== null && pide > libre);
  return n;
}
const elegirGuardadas = (n) => ($('origen').value === 'guardadas' ? guardadas() : delGrupo(Number($('origen').value))).slice(0, n);

$('varias').onclick = () => dialogoVarias();
$('origen').onchange = () => ajustarVarias(true);
$('dialogo-varias').oninput = (e) => {
  $('error-varias').textContent = '';
  if (e.target !== $('origen')) ajustarVarias();
};
$('cantidad').onchange = () => {
  $('cantidad').value = Math.max(1, ajustarVarias());
  ajustarVarias();
};
$('dialogo-varias').querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  const n = ajustarVarias(), url = $('url-varias').value.trim();
  if (n < 1) return;
  try {
    let lista, pagina = null;
    if ($('origen').value === 'nuevas') {
      const plantilla = plantillaDe($('plantilla-varias'));
      const datos = { nombre: $('nombre-varias').value.trim() || t('sesion'), color: plantilla?.color ?? COLORES[0], navegador: $('navegador-varias').value, url_inicial: url };
      // Con plantilla todas llevan su color; sin ella, uno por grupo.
      lista = await invoke('crear_varias', { cantidad: n, datos, colores: plantilla ? [] : COLORES });
      await recargar();
    } else {
      lista = elegirGuardadas(n);
      pagina = url ? await invoke('comprobar_pagina', { texto: url }) : null;
    }
    $('dialogo-varias').close();
    abrirTanda(lista, pagina);
  } catch (error) {
    $('error-varias').textContent = textoDeError(error);
  }
};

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
  pintarPlantillas();
  await pintarEnlaces();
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

$('nueva').onclick = () => nuevaSesion();
$('temporal').onclick = () => abrirTemporal(enlace);
$('buscar').oninput = pintar;

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open], :popover-open') || e.target.closest('footer')) return;
  const botones = [...$('lista').querySelectorAll('.abrir')];
  const enBuscar = document.activeElement === $('buscar');
  if (e.ctrlKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    if (e.shiftKey) abrirTemporal(enlace);
    else nuevaSesion();
  } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const id = document.activeElement.closest('.fila')?.dataset.id;
    if (id) moverConTeclado(id, e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const i = botones.indexOf(document.activeElement);
    if (e.key === 'ArrowUp' && i <= 0) $('buscar').focus();
    else mover(botones, e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter' && enBuscar) {
    e.preventDefault();
    botones[0]?.click();
  } else if (e.key === 'Escape') {
    // El primer Escape limpia la busqueda; el siguiente descarta el enlace.
    if (!$('buscar').value) ponerEnlace(null);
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
  await listen('enlace', recogerEnlace);
  await listen('sesion-cerrada', () => recargar().then(medir));
  await listen('sesiones-cambiaron', () => recargar());
  // El boton de maximizar del propio navegador amplia su casilla, o la devuelve al mosaico.
  await listen('sesion-maximizada', (e) => ampliar(ampliada === e.payload ? null : e.payload));
  window.addEventListener('focus', () => {
    recargar();
    // Al volver de Windows, la eleccion pudo cambiar.
    if ($('ajustes').open) pintarEnlaces();
  });
  instalados = await invoke('listar_navegadores');
  await recargar();
  await recogerEnlace();
  if (!instalados.length) avisar(t('sin_navegadores'));
  const ocupados = await atajosOcupados();
  if (ocupados) avisar(ocupados);
})().catch((e) => avisar(textoDeError(e)));
