import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertEngineInterface } from '../public/emulator.js';

const directory = resolve(process.argv[2] ?? 'public/engine');
const scratch = await mkdtemp(resolve(tmpdir(), 'pokelink-engine-'));
try {
  // Emscripten emits a classic script with a CommonJS export on Node.
  // Keep the binary alongside it for loaders that read it from disk.
  const loader = resolve(scratch, 'mgba.cjs');
  const binary = resolve(scratch, 'mgba.wasm');
  await Promise.all([
    copyFile(resolve(directory, 'mgba.js'), loader),
    copyFile(resolve(directory, 'mgba.wasm'), binary),
  ]);
  const { default: createModule } = await import(pathToFileURL(loader).href);
  if (typeof createModule !== 'function') throw new Error('El cargador de mGBA no exporta su inicializador.');
  const core = await createModule({ locateFile: (name, prefix) => name.endsWith('.wasm') ? binary : prefix + name });
  assertEngineInterface(core);
  const allocation = core._malloc(64);
  if (!allocation) throw new Error('El motor no puede reservar memoria.');
  core._free(allocation);
  console.log('mGBA WASM validado.');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
