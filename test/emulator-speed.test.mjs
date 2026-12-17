import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openEmulator } from '../public/emulator.js';

test('the ×2 scheduler runs twice as many emulation frames at the same display cadence', async t => {
  const globals = ['document', 'createMgbaModule', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const previous = globals.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  t.after(() => globals.forEach((key, i) => {
    if (previous[i]) Object.defineProperty(globalThis, key, previous[i]);
    else delete globalThis[key];
  }));
  let frame;
  let frames = 0;
  const core = {
    HEAPU8: new Uint8Array(4096), _malloc: () => 1, _free() {},
    _mgbawasm_load: () => 1, _mgbawasm_unload() {},
    _mgbawasm_platform: () => 0, _mgbawasm_run_frame: () => { frames++; },
    _mgbawasm_video_ptr: () => 100, _mgbawasm_video_width: () => 1, _mgbawasm_video_height: () => 1,
    _mgbawasm_framerate_micro: () => 50_000_000, _mgbawasm_audio_available: () => 0, _mgbawasm_sample_rate: () => 32768,
    _mgbawasm_read_audio: () => 0, _mgbawasm_set_keys() {},
    _mgbawasm_sram_save: () => 0, _mgbawasm_sram_ptr: () => 0, _mgbawasm_sram_load: () => 1,
  };
  globalThis.createMgbaModule = async () => core;
  globalThis.document = { createElement: () => ({}), head: { append: script => script.onload() } };
  globalThis.requestAnimationFrame = next => { frame = next; return 1; };
  globalThis.cancelAnimationFrame = () => { frame = null; };
  const canvas = { getContext: () => ({
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(4) }),
    putImageData() {},
  }) };
  const game = await openEmulator({ canvas, rom: new Uint8Array(192), buttons: () => 0, reportError: assert.fail });
  game.resume();
  frame(0);
  frame(20);
  assert.equal(frames, 2);
  game.setSpeed(2);
  frame(40);
  const before = frames;
  frame(60);
  frame(80);
  assert.equal(frames - before, 4);
  game.setSpeed(1);
  frame(100);
  const normal = frames;
  frame(120);
  assert.equal(frames - normal, 1);
  game.close();
  assert.equal(frame, null);
});
