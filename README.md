# PokéLink Online

Página web en español para cargar ROMs de Game Boy Advance, gestionar partidas locales y reunir a dos personas en una sala privada. **El enlace Mplayer en el navegador está pendiente**. La sala valida la identidad de la ROM, mantiene la sesión de ambos clientes y muestra el estado de presencia.

## Arranque local

Requiere Node.js 22 o posterior. Desde esta carpeta:

```powershell
npm start
```

Abrir [http://localhost:3000](http://localhost:3000). La página y las salas arrancan sin instalar paquetes. La interfaz usa módulos nativos de JavaScript. La presencia, salida y comparación de ROMs usan HTTP con polling, con datos en memoria del proceso. Reiniciar el servidor cierra las salas.

## Núcleo para jugar individualmente

El build de Vercel prepara mGBA automáticamente con `scripts/build-engine.sh`. El script usa revisiones fijas del shim, el núcleo y Emscripten. Antes de copiar el resultado a `public/engine/`, instancia el binario y comprueba la API que usa el navegador. En Linux también puedes ejecutar el mismo comando para preparar el motor localmente.

1. Compilar el repositorio [wasm-gaming/mGBA-wasm](https://github.com/wasm-gaming/mGBA-wasm) con su script de WASM a partir de una revisión fijada y con sus dependencias de compilación. Su build oficial genera `dist/mgba/mgba.js` y `dist/mgba/mgba.wasm`. Partir de la revisión documentada en [la auditoría](docs/TECHNICAL_ANALYSIS.md) y registrar el commit exacto.
2. Colocar los dos artefactos juntos en `public/engine/`. La página usa directamente los símbolos del shim, un cargador clásico que define `createMgbaModule` y el binario correspondiente. Servir ambos desde el mismo origen.
3. Recargar y comprobar que aparece **Motor mGBA**. Seleccionar un archivo `.gba`, importar opcionalmente un `.sav` y pulsar **Jugar**. La comprobación de recursos solo verifica que estén publicados. Una prueba jugada sigue siendo necesaria para confirmar compatibilidad.
4. En PC se puede jugar con teclado o un mando estándar. En pantallas táctiles aparecen controles en la consola. Al regresar de otra aplicación, pulsa **Continuar**. Usa **Exportar SAV** para sacar una copia de la partida de batería. El botón **Velocidad ×2** duplica el avance de la emulación individual y silencia el audio hasta volver a ×1.

Antes de distribuir el binario, conservar los avisos de licencia y publicar la fuente cubierta por MPL-2.0 que corresponde al artefacto, según [LICENSES.md](docs/LICENSES.md). Ninguna ROM, BIOS ni partida viene incluida.

## Sala privada en redes diferentes

Ambos jugadores abren el mismo dominio, seleccionan el mismo archivo ROM y usan el código privado. El navegador envía el hash SHA-256 y la versión de la sala. La ROM y el SAV se procesan localmente. El tiempo mostrado corresponde al servidor HTTP.

### Compartir la consola

Con el juego abierto y el compañero conectado, pulsa **Compartir mi pantalla**. El otro jugador abre **Ver pantalla del compañero**. Si ambos comparten, cada persona puede ver su consola al lado de la del otro. **Vista grande** amplía ambas consolas y mantiene los controles accesibles. Solo se comparte el canvas del juego.

Por defecto, la sala transmite una vista de baja frecuencia mediante HTTP. Se reemplaza la imagen JPEG anterior con cada actualización y la última imagen caduca después de cinco segundos. Solo se suben imágenes cuando el otro integrante abre la vista. Esto usa el mismo Redis que las salas y consume comandos y ancho de banda adicionales mientras alguien mira.

Para video más fluido, es opcional usar WebRTC con coturn y autenticación REST. Establece `POKELINK_TURN_URLS` con sus URLs TURN separadas por comas y `POKELINK_TURN_SECRET` con su secreto compartido. La sala entrega credenciales temporales a miembros autenticados. Compartir la pantalla no sincroniza el juego ni modifica el estado de Mplayer.

### Desplegar en Vercel

1. Importa este proyecto de Git en Vercel o vincula la carpeta con la CLI `npx vercel`. Usa el directorio raíz del proyecto y el preset **Other**. `vercel.json` sirve la interfaz desde `public` y enruta las solicitudes a la función `api/rooms.mjs` de Node.
2. En **Storage / Marketplace**, conecta **Upstash Redis** y asigna `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN` al entorno que vayas a desplegar. Si administras esas variables manualmente, hazlo en el panel y usa [.env.example](.env.example) como referencia de nombres. Reinicia el despliegue tras cambiar las variables. Las salas usan Redis con caducidad y actualizaciones atómicas. Localmente se usa memoria y no se necesita Upstash.
3. El comando configurado en `vercel.json` compila y publica `public/engine/mgba.js`, `public/engine/mgba.wasm` y los avisos de licencia. Si el proyecto tenía un Build Command personalizado, desactiva ese override o usa `bash scripts/build-engine.sh`. El registro debe terminar con **mGBA WASM validado** antes de que el despliegue quede listo.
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

Las pruebas cubren archivos de la página, ingreso y capacidad de salas, rechazo por ROM/protocolo, aislamiento de tokens, caducidad y señalización de video. La función de Vercel se prueba con un Redis de prueba y el avance ×2 se verifica con un núcleo simulado. Estas pruebas no ejecutan mGBA real ni transmiten video entre navegadores. El plan de validación de Mplayer sigue en [COMPATIBILITY.md](docs/COMPATIBILITY.md).
