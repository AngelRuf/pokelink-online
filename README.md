# PokéLink Online

Página web en español para cargar ROMs de Game Boy Advance, gestionar partidas locales y reunir a dos personas en una sala privada. El cable GBA para el cooperativo de Quetzal corre un mGBA por jugador. [Compatibilidad probada](docs/COMPATIBILITY.md).

## Arranque local

Requiere Node.js 22 o posterior. Desde esta carpeta:

```powershell
npm start
```

Abrir [http://localhost:3000](http://localhost:3000). La página y las salas arrancan sin instalar paquetes. La interfaz usa módulos nativos de JavaScript. La presencia, salida y comparación de ROMs usan HTTP con polling, con datos en memoria del proceso. Reiniciar el servidor cierra las salas.

## Núcleo mGBA

El build de Vercel prepara mGBA automáticamente. En Linux, `POKELINK_BUILD_SIO=1 bash scripts/build-engine.sh` compila desde las revisiones fijadas, ejecuta las pruebas del núcleo y el cable y copia los artefactos a `public/engine/`.

1. Compilar el repositorio [wasm-gaming/mGBA-wasm](https://github.com/wasm-gaming/mGBA-wasm) con su script de WASM a partir de una revisión fijada y con sus dependencias de compilación. Su build oficial genera `dist/mgba/mgba.js` y `dist/mgba/mgba.wasm`. Partir de la revisión documentada en [la auditoría](docs/TECHNICAL_ANALYSIS.md) y registrar el commit exacto.
2. Colocar los dos artefactos juntos en `public/engine/`. La página usa directamente los símbolos del shim, un cargador clásico que define `createMgbaModule` y el binario correspondiente. Servir ambos desde el mismo origen.
3. Recargar y comprobar que aparece **Motor mGBA**. Seleccionar un archivo `.gba`, importar opcionalmente un `.sav` y pulsar **Jugar**. La comprobación de recursos solo verifica que estén publicados. Una prueba jugada sigue siendo necesaria para confirmar compatibilidad.
4. En PC se puede jugar con teclado o un mando estándar. En pantallas táctiles aparecen controles en la consola. Al regresar de otra aplicación, pulsa **Continuar**. Usa **Exportar SAV** para sacar una copia de la partida de batería. El botón **Velocidad ×2** duplica el avance de la emulación individual y silencia el audio hasta volver a ×1.

Antes de distribuir el binario, conservar los avisos de licencia y publicar la fuente cubierta por MPL-2.0 que corresponde al artefacto, según [LICENSES.md](docs/LICENSES.md). Ninguna ROM, BIOS ni partida viene incluida.

## Sala privada en redes diferentes

Ambos jugadores abren el mismo dominio, seleccionan el mismo archivo ROM y usan el código privado. El navegador envía el hash SHA-256 y la versión de la sala. La ROM y el SAV se procesan localmente. El tiempo mostrado corresponde al servidor HTTP.

### Cooperativo de Quetzal

Con la ROM y la partida de cada jugador abiertas, entren a la misma sala y pulsen **Conectar cable GBA** desde el mapa en ambos navegadores. Si ya estaban esperando en COOP, vuelvan al mapa con **B**. Tras ver **Cable conectado**, los dos eligen **START → COOP → 2J**. Cuando el invitado esté esperando, el anfitrión confirma con **A**. En **COOP → Info jugadores** se puede comprobar que el compañero aparece.

Los datos del cable viajan por un canal WebRTC ordenado. Si ya hay video en vivo al conectar el cable, el anfitrión aprovecha esa conexión. Mantengan abierta esa transmisión mientras juegan. La latencia del enlace puede ralentizar el juego y el control ×2 queda deshabilitado durante la conexión. Si los routers impiden la conexión directa, se puede usar TURN. La prueba local funcionó con Pokémon Quetzal Alpha 9 en español. Redes distintas y Android quedan por verificar.

### Compartir la consola

Con el juego abierto y el compañero conectado, pulsa **Compartir mi pantalla**. El otro jugador abre **Ver pantalla del compañero**. Si ambos comparten, cada persona puede ver su consola al lado de la del otro. **Vista grande** muestra las pantallas y el botón **×2**. Sal con **Esc** o con doble clic en una pantalla. Solo se comparte el canvas del juego.

La sala intenta primero video WebRTC a 30 cuadros por segundo. El cuadro se escala de 240 × 160 a 960 × 640 sin suavizar los píxeles del juego. Si falla la conexión de video, se usa una vista por imágenes con hasta tres actualizaciones por segundo. Las imágenes pasan por Redis solo mientras el compañero tiene abierta la vista y la última caduca después de cinco segundos.

Para retransmitir el cable o usar video WebRTC, se puede configurar coturn con autenticación REST. Establece `POKELINK_TURN_URLS` con sus URLs TURN separadas por comas y `POKELINK_TURN_SECRET` con su secreto compartido. La sala entrega credenciales temporales a miembros autenticados.

### Desplegar en Vercel

1. Importa este proyecto de Git en Vercel o vincula la carpeta con la CLI `npx vercel`. Usa el directorio raíz del proyecto y el preset **Other**. `vercel.json` sirve la interfaz desde `public` y enruta las solicitudes a la función `api/rooms.mjs` de Node.
2. En **Storage / Marketplace**, conecta **Upstash Redis** y asigna `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` al entorno que vayas a desplegar. Si administras esas variables manualmente, hazlo en el panel y usa [.env.example](.env.example) como referencia de nombres. Reinicia el despliegue tras cambiar las variables. Las salas usan Redis con caducidad y actualizaciones atómicas. Localmente se usa memoria y no se necesita Upstash.
3. El comando configurado en `vercel.json` compila y publica `public/engine/mgba.js`, `public/engine/mgba.wasm` y los avisos de licencia. Si el proyecto tenía un Build Command personalizado, desactiva ese override o usa `POKELINK_BUILD_SIO=1 bash scripts/build-engine.sh`. El registro incluye **mGBA WASM validado** y **Cable GBA verificado entre dos instancias WASM independientes**.
4. Ejecuta `npm test` antes de publicar. Después de publicar, abre el dominio HTTPS en dos navegadores, usa una ROM idéntica en ambos, prueba creación e ingreso a la sala, juega individualmente y abre el video. Repite en PC y Android desde redes distintas. El flujo de despliegue está preparado y todavía requiere validación con un proyecto Vercel y Redis reales.

### Despliegue alternativo con Docker

En un host con contenedores, ejecuta:

```text
docker compose up -d --build
```

La configuración de muestra enlaza Node al puerto 3000 de loopback. Configura el proxy del host para reenviar HTTPS a `127.0.0.1:3000` conservando el encabezado Host. No se desplegó un dominio público desde este entorno. La PWA incluye manifest y caché para la interfaz, independiente de los archivos del usuario. HTTPS o localhost son necesarios para el hash y los bloqueos de guardado. La instalación en Android requiere una prueba en dispositivo.

## Pruebas

```powershell
npm test
```

Las pruebas de Node cubren los archivos de la página, el acceso a las salas, el video, el protocolo del cable y el avance ×2 con un núcleo simulado. El build del motor ejecuta además un cartucho de diagnóstico en dos núcleos mGBA WASM reales. Los resultados de Quetzal están en [COMPATIBILITY.md](docs/COMPATIBILITY.md).
