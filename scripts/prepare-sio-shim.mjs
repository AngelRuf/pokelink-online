import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const directory = resolve(process.argv[2]);
const file = resolve(directory, 'mgba_shim.c');
const original = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
const frameEntry = 'EXPORT void mgbawasm_run_frame(void) {';
const frameBody = '\tcore->runFrame(core);\n\tcore->currentVideoSize(core, &videoWidth, &videoHeight);';
if (original.split(frameEntry).length !== 2 || original.split(frameBody).length !== 2) {
  throw new Error('La estructura del shim de mGBA cambió; comprueba la revisión fijada.');
}
await Promise.all(['pokelink-sio.h', 'pokelink-sio.c', 'pokelink-wasm.inc'].map(name =>
  copyFile(new URL('../engine/' + name, import.meta.url), resolve(directory, name))));
const patched = original
  .replace(frameEntry, '#include "pokelink-wasm.inc"\n\nstatic void pokelinkRender(void);\n\n' + frameEntry)
  .replace(frameBody, '\tif (pokelinkRunFrame()) pokelinkRender();\n}\n\n' +
    'EXPORT void pokelink_sio_render(void) { pokelinkRender(); }\n\n' +
    'static void pokelinkRender(void) {\n\tcore->currentVideoSize(core, &videoWidth, &videoHeight);');
await writeFile(file, patched);
