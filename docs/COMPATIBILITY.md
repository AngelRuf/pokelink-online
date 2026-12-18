# PokéLink Online · Compatibilidad y pruebas

## Edición inicial

**Pokémon Quetzal Alpha 9 en español** inició su modo cooperativo local con **mGBA 0.10.5** en Windows. SHA-256 del archivo probado: `1563c2c64631fa298294e52d0659f580cef83dfb6300cb65fd8fb4c641a22c53`. Quetzal Online declara Alpha 9 y comprueba título, código e instrucciones esperadas. El script de red y otras compilaciones de la ROM siguen pendientes de validar. [Requisitos de Quetzal Online](https://github.com/OneLostGamer/Quetzal-Online#what-you-need) · [Comprobaciones del script](https://github.com/OneLostGamer/Quetzal-Online/blob/main/Quetzal-Online.lua).

## Matriz

| Escenario | Estado en PokéLink | Evidencia requerida |
| --- | --- | --- |
| Dos instancias de escritorio, enlace local de mGBA | Inicio confirmado | Ambas partidas ingresaron a COOP → 2J, el anfitrión aceptó con A y el otro entrenador apareció en Info jugadores. Pendiente verificar movimiento simultáneo y visibilidad en el mismo mapa. |
| Dos instancias de escritorio, Lua/TCP local | Pendiente | Registrar ambas vistas y logs de negociación, enlace y cierre. Usar guardados separados. |
| Dos equipos de escritorio en redes distintas | Pendiente | Repetir con red privada autorizada. Registrar RTT, comportamiento al perder conexión y nueva negociación. |
| Dos instancias WASM en un mismo proceso | Inicio confirmado con compilación de referencia | Con la ROM de prueba y los guardados cargados en memoria, el binario web de mGBA-splitscreen inició COOP → 2J. Info jugadores mostró al segundo entrenador. La prueba se ejecutó en Node con el cargador web y no usa el binario de producción de PokéLink. |
| Un núcleo WASM independiente por jugador | Inicio y movimiento confirmados en Chrome local | El cartucho de diagnóstico leyó las palabras de ambos núcleos. En dos contextos de Chrome con guardados separados, la sala negoció un canal WebRTC, Alpha 9 inició COOP → 2J, Info jugadores mostró al invitado y ambos personajes respondieron a sus controles. |
| Dos computadoras en la misma red y luego en redes distintas | Pendiente | Sala privada y Mplayer 2P comprobados en cada escenario. |
| Windows y Android en redes distintas | Pendiente | Chrome en Android, controles multitáctiles y recuperación después de suspensión. |
| Dos Android en redes distintas | Pendiente | La misma prueba sin depender de escritorio. |
| Combate individual, doble e intercambio | Pendiente | Aceptación en el juego, ida y vuelta del enlace interno y persistencia del SAV tras cerrar y volver a cargar. |
| Rechazos y aislamiento | Pendiente | ROM distinta, protocolo distinto y tercer jugador rechazados. Sin mensajes cruzados entre salas ni entre sesiones consecutivas. |
| Caída, salida, latencia y recuperación | Pendiente | Cierre voluntario, pérdida de red, latencia variable, suspensión, restauración de parches si se usan y nueva negociación después del retorno. |

El autor de Quetzal Online reporta funcionamiento de exploración, intercambios, combates individuales y dobles, y salida de un jugador. Esos resultados se usarán para orientar las pruebas. [Estado upstream](https://github.com/OneLostGamer/Quetzal-Online#what-works).

## Primera corrida

1. Preparar dos directorios locales de prueba con la misma ROM Alpha 9 y dos partidas independientes, preferentemente con IDs de entrenador distintos. Si falta un SAV, iniciar una partida nueva en esa instancia. Respaldar los originales y registrar SHA-256 de la ROM en local.
2. Ejecutar primero el enlace local de mGBA sin el Lua. Repetir con el flujo TCP del autor usando instancias normales separadas, el mismo script en ambas y el puerto local documentado. En ambos clientes abrir `START → MPLAYER → 2P`, completar la confirmación y verificar movimiento desde los dos controles.
3. Registrar versión y build del emulador, referencia exacta del script, hash de ROM, sistema, tipo de red y versión del protocolo. Para un fallo, anotar paso, pantalla y estado de ambos lados. Mantener fuera del registro compartido IPs privadas, IDs de entrenador y contenido del guardado.
4. Repetir con una red privada autorizada entre equipos. Probar un cambio de mapa, cierre voluntario, pérdida de red y reconexión. Con las copias, ejecutar combate e intercambio y reabrir ambos SAV para comprobar qué persistió.
5. Habilitar compatibilidad en PokéLink únicamente tras repetir esos pasos en la plataforma a la que se refiere el estado. Una ROM idéntica en ambos clientes y el éxito del relay son validaciones previas a la sesión del juego.

En la prueba local se usaron dos copias de la ROM con nombres distintos. mGBA 0.10.5 abrió el guardado del segundo jugador desde la copia con extensión `.sa2` al iniciar su ventana multijugador. El enlace se estableció desde el menú propio del juego, con el cable local del emulador. La sesión de escritorio no verifica el adaptador remoto de PokéLink.

En el diagnóstico WASM se importaron y exportaron dos guardados distintos, por jugador. Al exportarlos sin guardar nuevos avances en el juego, los 131 072 bytes de batería de cada partida coincidieron con los del archivo que se importó para ese jugador.

## Alcance del adaptador independiente

Cada dispositivo ejecuta su propia instancia de mGBA. La interfaz de enlace intercambia palabras de 16 bits y metadatos fijos de transferencia. El guardado sigue bajo el control del emulador local. Esta primera implementación cubre el modo serial MULTI y espera la respuesta del otro dispositivo antes de finalizar la transferencia del anfitrión.

El reloj compartido impide que el invitado se adelante al emulador que inicia cada transferencia, incluso cuando el juego espera la siguiente interrupción de pantalla. Con ese límite, el anfitrión y el invitado completaron el inicio cooperativo y respondieron a sus controles. La prueba local intercambió más de 3 300 palabras en ambos núcleos. En el entorno de Chrome automatizado fue necesario usar candidatos locales sin mDNS para verificar el canal WebRTC. La calidad de juego y la conectividad entre redes domésticas distintas quedan por medir.

En un tramo de 120 fotogramas de Alpha 9 se midieron 1 080 transferencias seriales. En otra prueba con 40 ms de ida y vuelta simulados, el inicio de COOP avanzó a unos 3 FPS y el anfitrión pudo confirmar con una pulsación breve de A mientras esperaba una respuesta del cable. La sala muestra los FPS de emulación y el tiempo de transferencia medido por el anfitrión.
