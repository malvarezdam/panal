# Panal

*[English](README.en.md)*

App de Windows para tener varias cuentas abiertas a la vez. Cada sesión es una ventana real de Brave, Chrome o Edge con sus propias cuentas, cookies, historial y extensiones, como si fuera otro navegador.

![Mosaico con cuatro sesiones abiertas a la vez](capturas/mosaico.png)

- **Cuentas separadas de verdad:** lo que inicias en una sesión no existe en las demás, y sigue ahí al volver a abrirla.
- **Mosaico:** todas las ventanas a la vista dentro de la app. Si son muchas, en miniatura y en vivo.
- **Hasta 100 sesiones en 10 grupos,** con colores, notas, búsqueda y orden a tu gusto.
- **Varias de golpe:** abre las que quieras en una misma página, o las que tenías la última vez.
- **Temporales:** se borran solas al cerrarlas.
- **Plantillas** para repetir página y navegador, y **enlaces de otros programas** en la sesión que elijas.

En español e inglés. Tus datos se quedan en tu equipo.

<img src="capturas/panel.png" alt="Panel con las sesiones repartidas en dos grupos" width="320">

## Instalar

1. Necesitas Windows 10 u 11 y al menos uno de estos navegadores: Brave, Chrome o Edge.
2. Descarga el instalador (`Panal_…_x64-setup.exe`) de [la última versión](https://github.com/malvarezdam/panal/releases/latest) y ejecútalo. No pide permisos de administrador.
3. El instalador no está firmado, así que Windows puede mostrar «Windows protegió su PC». Si confías en quien te lo dio, pulsa **Más información** y **Ejecutar de todas formas**.

## Usar

| Quiero… | Cómo |
|---|---|
| Crear una sesión | **Nueva** o `Ctrl+N`: elige nombre, color, navegador y página inicial |
| Abrirla | Haz clic en ella. Si ya estaba abierta, su ventana pasa al frente |
| Usar una cuenta sin dejar rastro en la lista | **Temporal** o `Ctrl+Mayús+N`: se borra todo al cerrarla |
| Quedarme con una temporal | Menú **⋯** > **Conservar sesión…** |
| Abrir muchas de golpe | **Varias**: elige cuántas, en qué página y si son nuevas o de las guardadas |
| Repetir página, navegador y color en sesiones nuevas | Menú **⋯** > **Guardar como plantilla…** y luego elígela en **Nueva** o en **Varias**. No copia las cuentas |
| Abrir, cerrar, renombrar o eliminar un grupo | Menú **⋯** del grupo |
| Seguir donde lo dejé | **Reabrir las … de la última vez**, encima de la lista. Recuerda las que estuvieron abiertas juntas al menos un minuto |
| Ordenar la lista o cambiar una sesión de grupo | Arrástrala, o usa `Alt+↑` y `Alt+↓`. Para llevarla a un grupo vacío, menú **⋯** > **Editar** |
| Apuntar qué cuenta tiene una sesión | Menú **⋯** > **Editar** > **Nota**. También sirve para buscarla. No escribas contraseñas: se guarda sin cifrar |
| Ver todas a la vez | **Ver en mosaico**. Si son muchas se ven en miniatura: pulsa una para usarla |
| Ver solo un grupo en el mosaico | La lista desplegable de abajo a la izquierda |
| Liberar espacio | Menú **⋯** > **Limpiar caché**. No cierra tus cuentas |
| Empezar de cero | Menú **⋯** > **Vaciar datos…** |
| Elegir en qué sesión se abre un enlace de otro programa | Actívalo en **⚙** (ver abajo). Al pulsar el enlace, elige una sesión o **Temporal** |
| Mostrar el panel desde otro programa | `Ctrl+Alt+M` |
| Abrir una temporal desde otro programa | `Ctrl+Alt+T` |

Cerrar el panel lo deja como icono junto al reloj. Para salir, haz clic derecho en el icono y elige **Salir**; los navegadores siguen abiertos.

En **⚙** se cambian los atajos, el navegador de las temporales y el inicio con Windows, y se eliminan las plantillas.

**Enlaces de otros programas.** En **⚙**, marca **Ofrecer esta app como navegador**, pulsa **Elegir en Windows…** y pon Panal como predeterminado para HTTP y HTTPS. Desde entonces, los enlaces del correo o de un chat te preguntan en qué sesión abrirse. Para dejarlo, elige antes otro navegador en Windows y luego desmarca la casilla.

**¿Qué navegador elijo?** Brave es el que menos memoria usa con muchas sesiones. La primera descarga unos 41 MB y las siguientes unos 10 MB, porque reutilizan sus listas de bloqueo. Chrome descarga unos 7 MB y usa más memoria.

## Muchas sesiones

Puedes guardar hasta 100, en 10 grupos de 10. Lo que limita cuántas caben abiertas es la memoria: con Brave, unos 400 MB por sesión con una página como un artículo largo de Wikipedia. En un portátil con 16 GB de RAM se abrieron 32, y 38 con una página casi vacía.

- Si queda poca memoria, la app deja de abrir sesiones y te dice cuántas abrió. Cierra otros programas y abre el resto.
- Las miniaturas gastan procesador: con 38 sesiones recién abiertas, cerca de la mitad del de ese portátil.
- Las sesiones que abras antes de entrar en el mosaico pueden verse congeladas en miniatura hasta que las amplíes.

## Límites

- **No da anonimato.** Todas las sesiones usan la misma conexión y el mismo equipo, y una página puede relacionarlas.
- **No protege de quien use tu usuario de Windows:** podrá abrir tus sesiones.
- Borrar una sesión elimina sus archivos, pero no es un borrado forense del disco.
- Si el equipo se apaga de golpe, puede perderse lo último que hiciste, como una cuenta en la que entraste hace menos de un minuto.
- Cada sesión abierta gasta memoria como un navegador aparte: unos 500-750 MB con dos páginas.

## Tus datos

Están en `%LOCALAPPDATA%\PanalSesiones`:

- `sessions.json`: la lista de sesiones, los grupos y las plantillas.
- `ajustes.json`: tus preferencias.
- `recientes.json`: las sesiones que usaste juntas la última vez.
- `sessions\`: los datos de cada sesión.
- `temp\`: las temporales abiertas.

**No compartas esa carpeta ni la guardes en la nube:** contiene el acceso a tus cuentas.

Al desinstalar, se pregunta si quieres borrar las sesiones. Si eliges que no, seguirán ahí al volver a instalar.

## Si algo falla

- **«No se encontró Google Chrome»:** se desinstaló el navegador de esa sesión. Sus datos siguen guardados; vuelve a instalarlo para usarla.
- **«Hay archivos de la sesión en uso»:** cierra todas sus ventanas, espera unos segundos y repite.
- **«Otro programa ya usa Ctrl+Alt+M»:** elige otro atajo en **⚙**.

## Desarrollo

Requiere Rust y `cargo install tauri-cli`. Las pruebas usan Node 22 o posterior.

```powershell
cargo tauri dev                                      # abrir en desarrollo
cargo tauri build                                    # crear el instalador en la carpeta principal
cargo test --manifest-path src-tauri/Cargo.toml      # pruebas internas
```

Las pruebas de `pruebas/` manejan la app real. Compila antes con `cargo tauri build --debug --no-bundle` y ejecútalas de una en una, con la app cerrada y sin tocar el teclado.

| Prueba | Comprueba |
|---|---|
| `node pruebas/interfaz.mjs` | Lista, formularios y teclado |
| `node pruebas/mosaico.mjs` | Mosaico |
| `node pruebas/grupos.mjs` | Grupos, abrir varias y miniaturas |
| `node pruebas/enlaces.mjs` | Enlaces de otros programas |
| `node pruebas/orden.mjs` | Orden, notas y reabrir las últimas |
| `node pruebas/plantillas.mjs` | Plantillas |
| `node pruebas/temporales.mjs` | Temporales, bandeja, atajos y ajustes |
| `node pruebas/calidad.mjs` | Aislamiento, caché, fallos y rendimiento |
| `powershell -File pruebas/instalador.ps1` | Instalar y desinstalar |

El diseño y las decisiones están en [PLAN.md](PLAN.md).

## Licencia

[MIT](LICENSE).
