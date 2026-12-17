import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertEngineInterface } from '../public/emulator.js';

const directory = resolve(process.argv[2] ?? 'public/engine');
const [loader, wasm] = await Promise.all([
  readFile(resolve(directory, 'mgba.js')),
  readFile(resolve(directory, 'mgba.wasm')),
]);
const scratch = await mkdtemp(resolve(tmpdir(), 'pokelink-engine-'));
try {
  // Emscripten emits a classic script with a CommonJS export on Node.
  const file = resolve(scratch, 'mgba.cjs');
  await writeFile(file, loader);
  const { default: createModule } = await import(pathToFileURL(file).href);
  if (typeof createModule !== 'function') throw new Error('El cargador de mGBA no exporta su inicializador.');
  const core = await createModule({ wasmBinary: Uint8Array.from(wasm) });
  assertEngineInterface(core);
  const allocation = core._malloc(64);
  if (!allocation) throw new Error('El motor no puede reservar memoria.');
  core._free(allocation);
  console.log('mGBA WASM validado.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
