# PokéLink Online · Compatibilidad y pruebas

## Edición inicial

**Pokémon Quetzal Alpha 9** es la edición declarada por Quetzal Online. El código revisado usa comprobaciones de título/código e instrucciones esperadas para aceptar una ROM. El archivo exacto y su SHA-256 están pendientes de verificar con una copia aportada por el usuario. La versión de escritorio propuesta para validar es **mGBA 0.10.5**, build con scripting. Otras ediciones quedan sin validar. [Requisitos de Quetzal Online](https://github.com/OneLostGamer/Quetzal-Online#what-you-need) · [Comprobaciones del script](https://github.com/OneLostGamer/Quetzal-Online/blob/main/Quetzal-Online.lua).

## Matriz

| Escenario | Estado en PokéLink | Evidencia requerida |
| --- | --- | --- |
| Dos instancias de escritorio, enlace local de mGBA | Pendiente | Entrar en Mplayer 2P y verificar movimiento simultáneo, visibilidad mutua y un cambio de mapa. |
| Dos instancias de escritorio, Lua/TCP local | Pendiente | Registrar ambas vistas y logs de negociación, enlace y cierre. Usar guardados separados. |
| Dos equipos de escritorio en redes distintas | Pendiente | Repetir con red privada autorizada. Registrar RTT, comportamiento al perder conexión y nueva negociación. |
| Dos instancias WASM en el mismo PC | Pendiente | Enlace nativo observable y cada jugador con su propio control. |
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

**Bloqueo actual:** sin ROM Alpha 9 disponible en el entorno y sin binarios locales de mGBA/Emscripten identificados, la revisión llega hasta el análisis estático. Si el usuario conserva sus partidas, se necesitan únicamente copias para probarlas.
