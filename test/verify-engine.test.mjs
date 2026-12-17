import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

test('verifies a loader that reads its WASM binary from disk', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'pokelink-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const loader = `
    const fs = require('node:fs/promises');
    const path = require('node:path');
    module.exports = async function () {
      // Mimic a loader that reads the binary from disk even with options.
      await WebAssembly.instantiate(await fs.readFile(path.join(__dirname, 'mgba.wasm')));
      const core = { HEAPU8: new Uint8Array(64), _malloc: () => 1, _free() {} };
      for (const name of [
        'load', 'unload', 'platform', 'run_frame', 'video_ptr', 'video_width',
        'video_height', 'framerate_micro', 'audio_available', 'sample_rate',
        'read_audio', 'set_keys', 'sram_save', 'sram_ptr', 'sram_load',
      ]) core['_mgbawasm_' + name] = () => 0;
      return core;
    };
  `;
  await Promise.all([
    writeFile(join(directory, 'mgba.js'), loader),
    writeFile(join(directory, 'mgba.wasm'), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])),
  ]);
  const verifier = fileURLToPath(new URL('../scripts/verify-engine.mjs', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [verifier, directory]);
  assert.match(stdout, /mGBA WASM validado/);
});
