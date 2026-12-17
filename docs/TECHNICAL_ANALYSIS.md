# PokéLink Online · Auditoría técnica

Fecha de revisión: 17 de diciembre de 2026.

La primera ruta web que conviene probar es el enlace GBA de mGBA con un adaptador de transporte propio, después de validar Mplayer en escritorio. El port WASM aporta emulación, audio, video y datos de guardado. La coordinación del enlace remoto requiere un prototipo específico. La segunda ruta es adaptar el puente Lua de Quetzal Online si se obtiene autorización.

## Revisiones y alcance

| Referencia | Revisión identificada | Evidencia |
| --- | --- | --- |
| Quetzal Online | `a33dde9e93b1d06d3fa3bcff1b3bcb9a230426f7` obtenido del clon de referencia. Protocolo de red 1. | [Commit](https://github.com/OneLostGamer/Quetzal-Online/commit/a33dde9e93b1d06d3fa3bcff1b3bcb9a230426f7) |
| mGBA de escritorio | 0.10.5, `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`, versión elegida para la prueba. | [Release](https://github.com/mgba-emu/mgba/releases) · [Commit](https://github.com/mgba-emu/mgba/commit/26b7884bc25a5933960f3cdcd98bac1ae14d42e2) |
| mGBA que compila el port | `c034660f007c543233f1cadeb0ca13c71afd8f41`, valor por defecto de `MGBA_REF`. | [Script de build](https://github.com/wasm-gaming/mGBA-wasm/blob/main/scripts/build-mgba.sh) |
| mGBA-wasm | Rama `main`, paquete 0.3.1 según el manifiesto visible. SHA de la rama pendiente. | [Manifiesto](https://github.com/wasm-gaming/mGBA-wasm/blob/main/package.json) · [CORE.md](https://github.com/wasm-gaming/mGBA-wasm/blob/main/CORE.md) |

Se intentaron los tres clones superficiales. El shell devolvió `Could not resolve host: github.com` en los tres. La revisión de código fue estática mediante GitHub. La preprueba de entorno tampoco localizó `mgba` ni `emcc` en PATH. Quedan pendientes la compilación, la verificación de los artefactos y los dos SHA de rama. Cuando haya acceso Git, registrar `git rev-parse HEAD` en cada clon y contrastar los archivos contra esa revisión.

## Quetzal Online

- El script se ejecuta dentro de mGBA. La detección de compatibilidad consulta código y título del juego y comprueba instrucciones de la ROM previstas en los puntos de parcheo. Ese filtro no identifica por SHA-256 un archivo distribuido concreto.
- El anfitrión escucha por TCP y el invitado abre la conexión. El protocolo combina tipos de mensaje de un byte con cargas de tamaño definido. La recepción conserva bytes incompletos entre lecturas. Hay negociación de versión, comunicación del estado del juego, señal de arranque, identificación de entrenador y comandos de enlace de 16 bytes. El envío se agrupa por frame.
- El callback de frame ejecuta la lógica de cable y conexión. Hay estados de espera, negociación y enlace activo. Los roles del socket influyen en el arranque, que ambos jugadores inician dentro de Mplayer y confirma el anfitrión. El script usa lecturas y escrituras de memoria GBA para consultar estados y mover comandos por anillos de envío y recepción, respetando la capacidad al entregar. Los comandos recibidos esperan en una cola local.
- La sesión activa usa dos parches temporales en la imagen de cartucho emulada y valores de estado que permiten que el juego siga su lógica de enlace. La salida a espera restaura los parches y vacía la cola remota. Hay callbacks explícitos de reinicio y cierre. Para un port autorizado falta medir orden exacto de callbacks respecto a `runFrame`, latencia, crecimiento de colas y entrega parcial bajo presión.
- Batallas e intercambios pueden cerrar y reabrir el enlace interno de Mplayer. El transporte y la sala tienen ciclos de vida distintos al del juego. Un relay conectado no prueba que esos cambios de estado hayan funcionado.

Fuente primaria: [Quetzal-Online.lua](https://github.com/OneLostGamer/Quetzal-Online/blob/main/Quetzal-Online.lua).

## Núcleo web

| Capacidad | Evidencia estática y trabajo pendiente |
| --- | --- |
| Entrada GBA y A/V | El port carga ROM por bytes, renderiza a canvas y usa AudioWorklet. Probar el flujo con `File.arrayBuffer()`, emulación local y controles en los dispositivos objetivo. |
| Avance por frame | `mCore` ofrece `runFrame`. Inspeccionar el punto de integración del bucle del SDK y medir dónde procesar eventos. Para enlace SIO, verificar si se necesita coordinación por ciclos dentro del frame. |
| Memoria | `mCore` ofrece acceso de bus y acceso raw de 8, 16 y 32 bits. El SDK publicado no documenta una API de parcheo de cartucho. Direcciones GBA y punteros del heap WASM tienen espacios distintos. Verificar semántica de cartucho antes de exponer un shim, solo si la ruta autorizada lo necesita. |
| SAV | El port documenta `savedataClone` y `savedataRestore` con persistencia OPFS. Probar importación y exportación explícita de batería, tamaño, sincronización tras reiniciar y recuperación. Para PokéLink, usar IndexedDB como dueño de persistencia o desactivar la escritura automática del SDK antes de integrarla. |
| Ciclo de vida | La documentación describe un reset que vuelve a mapear el cartucho. Hay que probar que la sesión se invalide antes del reset o cierre y que el audio y los controles se liberen. |
| Link y Lua | El enlace upstream está compilado según `CORE.md`, pero el SDK opera una sola instancia y no lo conecta a una API multijugador. Su build deshabilita Lua y depurador. Activar Lua, por sí solo, no da acceso a sockets TCP arbitrarios en el navegador. |

Fuentes: [mCore](https://github.com/mgba-emu/mgba/blob/master/include/mgba/core/core.h) · [Documentación del port](https://github.com/wasm-gaming/mGBA-wasm/blob/main/CORE.md).

## Prototipo y criterio de avance

1. Ejecutar el enlace local de mGBA de escritorio como control positivo, con dos copias de trabajo de los guardados. Ejecutar por separado el flujo TCP documentado por Quetzal Online. Registrar una corrida local y otra entre redes mediante una red privada autorizada.
2. Para la ruta independiente, partir del enlace GBA de mGBA y de documentación pública del hardware. Primero llevar dos instancias WASM a una prueba de enlace local. Confirmar si el enlace de dos instancias se puede conducir desde el shim y si se puede suspender y reanudar en puntos de transferencia sin alejar a los emuladores del tiempo esperado. Probar Mplayer con movimiento en ambas direcciones y reingreso al enlace.
3. Solo si esa prueba pasa, prototipar el transporte remoto con relay WebSocket. Usar identificadores de sesión, orden por canal, límites y mensajes de juego validados. Medir latencia de ida y vuelta, desincronización y recuperación. Ante saturación de una cola de mensajes confiables, cerrar la negociación de forma explícita. La red no recibe una interfaz de lectura o escritura de memoria.
4. Si la precisión temporal del enlace directo no es viable con la latencia objetivo, registrar el fallo. La vía de Lua requiere permiso, emular las APIs necesarias o adaptar el código con autorización, y sustituir el transporte TCP por un canal compatible con navegador sin alterar el orden de entrega necesario.
5. Implementar la interfaz y desplegar públicamente después de probar dos clientes reales del juego. Los estados de sala, negociación y Mplayer activo se alimentan de evidencias distintas.

El control positivo se ejecutó en Windows con mGBA 0.10.5 y dos copias locales de Quetzal Alpha 9 en español. Se abrió COOP → 2J en ambos juegos. Tras confirmar con A, el anfitrión pudo abrir Info jugadores y ver al invitado. Se comprobó que el SHA-256 de cada guardado original permaneciera igual. Sigue pendiente la ejecución de Mplayer remoto desde dos navegadores.

El fork [mgba-splitscreen](https://github.com/Spuds0588/mgba-splitscreen) ejecuta todas las instancias GBA en el anfitrión para su modo en línea. Se comprobó el enlace local en el WASM del commit `a8cb708e04be7d0ba8eabfd6b44349a43bc59607` con las dos partidas cargadas en memoria. Las dos instancias entraron a COOP → 2J, se confirmó con A y la consola anfitriona mostró al otro entrenador en Info jugadores. El cargador web se ejecutó en un proceso de Node de diagnóstico. El WASM publicado por PokéLink conserva su implementación actual.

El modo con anfitrión ejecutaría dos emuladores con enlace nativo en un navegador. Para continuar una partida existente del invitado, requiere que el invitado autorice transferir una copia de su SAV al anfitrión. El anfitrión debe devolver el guardado actualizado al final de la sesión. Con emulación independiente, las ROM y los guardados permanecen en cada dispositivo y la red debe transportar los eventos del cable con sincronización del núcleo. La matriz de verificación está en [COMPATIBILITY.md](COMPATIBILITY.md).
