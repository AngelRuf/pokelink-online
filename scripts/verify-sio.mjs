import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openCableClock } from '../public/cable-clock.js';

// Original ARM test program. It configures the cable, exchanges known words
// and turns a pixel green only when both words can be read from the GBA bus.
function diagnosticRom(host) {
  const rom = Buffer.alloc(1024);
  const instructions = [];
  const literals = [];
  const emit = word => instructions.push(word);
  const load = (reg, value) => {
    literals.push({ index: instructions.length, reg, value });
    emit(0);
  };
  const storeHalf = (rd, base, offset = 0) => emit(0xE1C000B0 | base << 16 | rd << 12 | offset);
  load(1, 0x04000128); // SIOCNT
  emit(0xE3A02000); // MOV R2, #0
  storeHalf(2, 1, 12); // RCNT
  load(2, 0x2003); // Multiplayer serial mode, baud 3
  storeHalf(2, 1);
  load(2, host ? 0x1234 : 0xBEEF);
  storeHalf(2, 1, 2); // SIOMLT_SEND
  if (host) {
    load(2, 0x2083);
    storeHalf(2, 1);
  }
  load(4, 0xBEEF1234);
  emit(0xE5113008); // LDR R3, [R1, #-8] (SIOMULTI0 and SIOMULTI1)
  emit(0xE1530004); // CMP R3, R4
  emit(0x1AFFFFFC); // BNE back to LDR
  load(0, 0x04000000);
  load(2, 0x0403); // Mode 3, BG2 visible
  storeHalf(2, 0);
  load(0, 0x06000000);
  load(2, 0x03E0);
  storeHalf(2, 0);
  emit(0xEAFFFFFE); // B .

  let next = instructions.length;
  for (const { index, reg, value } of literals) {
    instructions[index] = 0xE59F0000 | reg << 12 | ((next - index - 2) * 4);
    instructions[next++] = value;
  }
  rom.writeUInt32LE(0xEA00002E, 0); // B to the code immediately after the header
  rom.write('POKELINK SIO', 0xA0);
  rom.write('PLKT', 0xAC);
  rom[0xB2] = 0x96;
  instructions.forEach((word, index) => rom.writeUInt32LE(word >>> 0, 0xC0 + 4 * index));
  return rom;
}

const directory = resolve(process.argv[2] ?? 'public/engine');
const scratch = await mkdtemp(resolve(tmpdir(), 'pokelink-sio-'));
try {
  const loader = resolve(scratch, 'mgba.cjs');
  const binary = resolve(scratch, 'mgba.wasm');
  await Promise.all([
    copyFile(resolve(directory, 'mgba.js'), loader),
    copyFile(resolve(directory, 'mgba.wasm'), binary),
  ]);
  const { default: factory } = await import(pathToFileURL(loader).href);
  const cores = await Promise.all(Array.from({ length: 2 }, () => factory({ locateFile: () => binary })));
  for (const [index, core] of cores.entries()) {
    const rom = diagnosticRom(index === 0);
    const ptr = core._malloc(rom.length);
    assert.ok(ptr);
    core.HEAPU8.set(rom, ptr);
    try {
      assert.equal(core._mgbawasm_load(ptr, rom.length, 0, 0, 0, 0, 1), 1);
    } finally { core._free(ptr); }
  }
  const queues = [[], []];
  const sessions = cores.map((core, index) =>
    openCableClock(core, index === 0 ? 'HOST' : 'JOIN', bytes => queues[1 - index].push(bytes)));
  try {
    for (let frame = 0; frame < 20; frame += 1) {
      sessions[0].tick();
      for (let turn = 0; queues.some(queue => queue.length); turn += 1) {
        assert.ok(turn < 40, 'The cable must reach a stable clock before the next frame.');
        for (const index of [1, 0]) {
          for (const bytes of queues[index].splice(0)) sessions[index].receive(bytes);
        }
      }
    }
    for (const [index, core] of cores.entries()) {
      sessions[index].render();
      assert.equal(core._pokelink_sio_completed(), 1);
      const ptr = core._mgbawasm_video_ptr();
      assert.ok(core.HEAPU8[ptr + 1] >= 248 && core.HEAPU8[ptr] === 0 && core.HEAPU8[ptr + 2] === 0,
        'The diagnostic ROM must see both serial words on the real GBA bus.');
    }
    console.log('Cable GBA verificado entre dos instancias WASM independientes.');
  } finally {
    sessions.forEach(session => session.close());
    cores.forEach(core => core._mgbawasm_unload());
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
