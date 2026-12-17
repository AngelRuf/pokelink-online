import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const directory = resolve(process.argv[2]);
const file = resolve(directory, 'mgba_shim.c');
const original = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
const frameEntry = 'EXPORT void mgbawasm_run_frame(void) {';
const frameRun = '\tcore->runFrame(core);';
if (original.split(frameEntry).length !== 2 || original.split(frameRun).length !== 2) {
  throw new Error('La estructura del shim de mGBA cambió; comprueba la revisión fijada.');
}
await Promise.all(['pokelink-sio.h', 'pokelink-sio.c', 'pokelink-wasm.inc'].map(name =>
  copyFile(new URL('../engine/' + name, import.meta.url), resolve(directory, name))));
const patched = original
  .replace(frameEntry, '#include "pokelink-wasm.inc"\n\n' + frameEntry)
  .replace(frameRun, '\tif (!pokelinkRunFrame()) return;');
await writeFile(file, patched);
