import { openCableClock } from './cable-clock.js';

const API = ['load', 'unload', 'platform', 'run_frame', 'video_ptr', 'video_width', 'video_height',
  'framerate_micro', 'audio_available', 'sample_rate', 'read_audio', 'set_keys', 'sram_save', 'sram_ptr', 'sram_load'];
let factory;

export function assertEngineInterface(core) {
  if (API.some(name => typeof core['_mgbawasm_' + name] !== 'function') ||
      typeof core._malloc !== 'function' || typeof core._free !== 'function' || !core.HEAPU8) {
    throw new Error('El motor instalado no tiene la interfaz mGBA WASM requerida.');
  }
}

export async function engineAvailable() {
  try {
    const results = await Promise.all(['mgba.js', 'mgba.wasm'].map(name => fetch('/engine/' + name, { method: 'HEAD' })));
    return results.every(response => response.ok);
  } catch { return false; }
}

async function loadFactory() {
  if (factory) return factory;
  factory = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/engine/mgba.js';
    script.onload = () => {
      if (typeof globalThis.createMgbaModule === 'function') resolve(globalThis.createMgbaModule);
      else reject(new Error('El cargador mGBA no expone createMgbaModule.'));
    };
    script.onerror = () => { script.remove(); reject(new Error('Falta instalar el motor mGBA en el servidor.')); };
    document.head.append(script);
  }).catch(error => { factory = null; throw error; });
  return factory;
}

export async function openEmulator({ canvas, rom, audio, buttons, reportError, onFrame }) {
  const createModule = await loadFactory();
  const core = await createModule({ locateFile: name => '/engine/' + name });
  assertEngineInterface(core);
  const run = (name, ...args) => core['_mgbawasm_' + name](...args);
  function withBytes(bytes, action) {
    const ptr = core._malloc(bytes.length);
    if (!ptr) throw new Error('Memoria insuficiente para cargar el archivo.');
    try {
      core.HEAPU8.set(bytes, ptr);
      return action(ptr);
    } finally { core._free(ptr); }
  }
  let samples = 0;
  let frameId;
  let paused = true;
  let closed = false;
  let image;
  let lastFrame;
  let backlog = 0;
  let nextAudio = 0;
  let speed = 1;
  let cable;
  const audioSources = new Set();
  const context = canvas.getContext('2d', { alpha: false });
  let duration;
  try {
    if (!withBytes(rom, ptr => run('load', ptr, rom.length, 0, 0, -1, 0, 1)) || run('platform') !== 0) {
      throw new Error('mGBA no pudo abrir este archivo como juego de GBA.');
    }
    if (audio) {
      samples = core._malloc(2048 * 4);
      if (!samples) throw new Error('Memoria insuficiente para iniciar el audio.');
    }
    const fps = run('framerate_micro') / 1_000_000;
    duration = fps >= 30 && fps <= 120 ? 1000 / fps : 1000 / 59.7275;
  } catch (error) {
    if (samples) core._free(samples);
    run('unload');
    throw error;
  }

  function draw() {
    const width = run('video_width');
    const height = run('video_height');
    if (!image || image.width !== width || image.height !== height) {
      canvas.width = width;
      canvas.height = height;
      image = context.createImageData(width, height);
    }
    const ptr = run('video_ptr');
    image.data.set(core.HEAPU8.subarray(ptr, ptr + image.data.length));
    context.putImageData(image, 0, 0);
    onFrame?.();
  }

  function playAudio() {
    if (!samples) return;
    const rate = run('sample_rate');
    const count = run('read_audio', samples, Math.min(2048, run('audio_available')));
    if (count <= 0 || rate < 8000 || audio.state !== 'running' || speed !== 1) return;
    const buffer = audio.createBuffer(2, count, rate);
    const stereo = new Int16Array(core.HEAPU8.buffer, samples, count * 2);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let index = 0; index < count; index += 1) {
      left[index] = stereo[index * 2] / 32768;
      right[index] = stereo[index * 2 + 1] / 32768;
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.onended = () => { audioSources.delete(source); source.disconnect(); };
    nextAudio = Math.max(nextAudio, audio.currentTime + 0.025);
    source.start(nextAudio);
    audioSources.add(source);
    nextAudio += buffer.duration;
  }

  function tick(time) {
    if (paused || closed) return;
    try {
      const interval = duration / speed;
      backlog += lastFrame === undefined ? interval : Math.min(time - lastFrame, duration * 4);
      lastFrame = time;
      let drew = false;
      if (cable) {
        const current = cable;
        run('set_keys', buttons() | current.clock.bufferedButtons());
        try {
          if (current.ready && backlog >= duration) current.clock.tick();
          if (current.clock.render()) draw();
        } catch (error) { current.fail(error); }
        playAudio();
        backlog %= duration;
        frameId = requestAnimationFrame(tick);
        return;
      }
      while (backlog >= interval) {
        run('set_keys', buttons());
        run('run_frame');
        playAudio();
        backlog -= interval;
        drew = true;
      }
      if (drew) draw();
      frameId = requestAnimationFrame(tick);
    } catch (error) { pause(); reportError(error); }
  }

  function clearAudio() {
    for (const source of audioSources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    audioSources.clear();
    nextAudio = 0;
  }
  function pause() {
    paused = true;
    cancelAnimationFrame(frameId);
    run('set_keys', 0);
    clearAudio();
  }

  return {
    supportsCable: typeof core._pokelink_sio_advance === 'function',
    queuePress(mask) { cable?.clock.queuePress(mask); },
    clearPresses() { cable?.clock.clearPresses(); },
    connectCable(role, send, fail) {
      if (closed || cable) throw new Error('El emulador ya tiene un cable conectado.');
      const connection = { clock: openCableClock(core, role, send), ready: role === 'JOIN', fail };
      cable = connection;
      speed = 1;
      clearAudio();
      return {
        ready() { if (cable === connection) connection.ready = true; },
        sample: () => connection.clock.sample(),
        receive(bytes) {
          if (cable !== connection) return;
          run('set_keys', buttons() | connection.clock.bufferedButtons());
          connection.clock.receive(bytes);
        },
        close() {
          if (cable !== connection) return;
          connection.clock.close();
          cable = null;
          backlog = 0;
          lastFrame = undefined;
        },
      };
    },
    resume() {
      if (!paused || closed) return;
      paused = false;
      backlog = 0;
      lastFrame = undefined;
      frameId = requestAnimationFrame(tick);
    },
    pause,
    setSpeed(value) {
      speed = value === 2 ? 2 : 1;
      backlog = 0;
      lastFrame = undefined;
      clearAudio();
    },
    restore(bytes) {
      const expected = run('sram_save');
      if (expected && expected !== bytes.length) throw new Error('El tamaño del SAV no coincide con el guardado del juego.');
      if (!withBytes(bytes, ptr => run('sram_load', ptr, bytes.length))) {
        throw new Error('mGBA rechazó esta partida SAV.');
      }
    },
    snapshot() {
      const length = run('sram_save');
      if (length <= 0) return null;
      const ptr = run('sram_ptr');
      return core.HEAPU8.slice(ptr, ptr + length);
    },
    close() {
      if (closed) return;
      pause();
      cable?.clock.close();
      cable = null;
      if (samples) core._free(samples);
      run('unload');
      closed = true;
    },
  };
}
