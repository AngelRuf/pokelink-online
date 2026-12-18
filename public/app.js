import { drawLandscape } from './scene.js';
import { configureRoom } from './room.js';
import { configureVideo } from './video.js';
import { configureCable } from './cable.js';
import { engineAvailable, openEmulator } from './emulator.js';
import { getSave, listSaves, putSave, equalBytes, claimSave, downloadSave } from './storage.js';

const $ = id => document.getElementById(id);
const defaults = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', a: 'KeyZ', b: 'KeyX', l: 'KeyA', r: 'KeyS', start: 'Enter', select: 'ShiftRight' };
const masks = { a: 1, b: 2, select: 4, start: 8, right: 16, left: 32, up: 64, down: 128, r: 256, l: 512 };
const labels = { up: 'Arriba', down: 'Abajo', left: 'Izquierda', right: 'Derecha', a: 'A', b: 'B', l: 'L', r: 'R', start: 'Start', select: 'Select' };
const keyboard = new Set();
const touch = new Map();
let controls = { ...defaults };
let assigning = null;
let rom;
let imported;
let game;
let lastSaved;
let releaseSave;
let audio;
let saveTimer;
let queuedSave = Promise.resolve();
let paused = false;
let operating = false;
let ready = false;
let selected = 0;
let speed = 1;

function setStatus(id, message, error = false) {
  $(id).textContent = message;
  $(id).classList.toggle('error', error);
}
const video = configureVideo({
  canvas: $('screen'), remote: $('remote-video'), share: $('share-video'), view: $('view-video'),
  frame: $('remote-frame'), placeholder: $('remote-placeholder'),
  hide: $('hide-video'), status: message => setStatus('video-status', message), isPlaying: () => Boolean(game && !operating),
});
const cable = configureCable({
  button: $('connect-cable'), status: message => setStatus('cable-status', message),
  performanceStatus: message => setStatus('cable-performance', message),
  getGame: () => !paused && !operating ? game : null,
  getVideoPipes: video.getCablePipes,
  onChange() {
    video.setCableActive(cable.active);
    if (cable.active) {
      if (speed !== 1) {
        speed = 1;
        game?.setSpeed(1);
      }
      $('stage').focus({ preventScroll: true });
    }
    render();
  },
});
function render() {
  $('placeholder').hidden = Boolean(game);
  $('screen').hidden = !game;
  $('game-actions').hidden = !game;
  $('touch').hidden = !game;
  $('play').disabled = Boolean(!rom || !ready || game || operating);
  $('rom').disabled = Boolean(operating || game);
  $('sav').disabled = Boolean(operating || game || !rom);
  $('stop').disabled = operating;
  $('export').disabled = operating;
  $('pause').disabled = operating || cable.active;
  $('pause').textContent = paused ? 'Continuar' : 'Pausar';
  $('speed').disabled = operating || !game || cable.active;
  $('speed').title = cable.active ? 'El modo cooperativo usa velocidad ×1 para sincronizar ambos juegos.' : '';
  $('speed').setAttribute('aria-pressed', String(speed === 2));
  $('speed').textContent = speed === 2 ? 'Volver a ×1' : 'Velocidad ×2';
  $('stage-title').textContent = rom ? rom.name : 'Carga un juego para empezar';
  video.refresh();
  cable.refresh();
}
function releaseInputs() {
  keyboard.clear();
  touch.clear();
  game?.clearPresses();
  document.querySelectorAll('#touch .held').forEach(button => button.classList.remove('held'));
}
function inputMask() {
  let mask = 0;
  for (const [key, code] of Object.entries(controls)) {
    if (keyboard.has(code) || [...touch.values()].some(input => input === key)) mask |= masks[key];
  }
  const buttons = { a: 0, b: 1, l: 4, r: 5, select: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad || pad.mapping !== 'standard') continue;
    for (const [key, index] of Object.entries(buttons)) if (pad.buttons[index]?.pressed) mask |= masks[key];
    if (pad.axes[0] < -.45) mask |= masks.left;
    if (pad.axes[0] > .45) mask |= masks.right;
    if (pad.axes[1] < -.45) mask |= masks.up;
    if (pad.axes[1] > .45) mask |= masks.down;
  }
  if ((mask & 48) === 48) mask &= ~48;
  if ((mask & 192) === 192) mask &= ~192;
  return mask;
}
function showActionKeys() {
  $('action-keys').textContent = 'A = ' + controls.a.replace(/^Key/, '') + ' · B = ' + controls.b.replace(/^Key/, '');
}
function showBindings() {
  showActionKeys();
  $('bindings').replaceChildren(...Object.entries(controls).map(([key, code]) => {
    const button = document.createElement('button');
    button.className = 'button secondary';
    button.type = 'button';
    button.textContent = labels[key] + ' · ' + code.replace(/^Key|^Arrow/, '');
    button.onclick = () => {
      assigning = key;
      setStatus('binding-status', 'Presiona una tecla para ' + labels[key] + '.');
    };
    return button;
  }));
}
function storeBindings() {
  try { localStorage.setItem('pokelink-controls', JSON.stringify(controls)); }
  catch { setStatus('binding-status', 'Los cambios se usarán durante esta visita.', true); }
  showBindings();
}

async function refreshSaves() {
  try {
    const saves = (await listSaves()).sort((a, b) => b.updated - a.updated);
    const rows = saves.map(save => {
      const row = document.createElement('li');
      const title = document.createElement('span');
      title.textContent = save.name + ' · ' + new Date(save.updated).toLocaleString('es-MX');
      const action = document.createElement('button');
      action.className = 'button secondary';
      action.type = 'button';
      action.textContent = 'Exportar';
      action.onclick = () => downloadSave(save.name, save.bytes);
      row.append(title, action);
      if (save.previous) {
        const previous = document.createElement('button');
        previous.className = 'button ghost';
        previous.type = 'button';
        previous.textContent = 'Respaldo';
        previous.onclick = () => downloadSave(save.name + '-respaldo', save.previous);
        row.append(previous);
      }
      return row;
    });
    $('save-list').replaceChildren(...rows);
    setStatus('save-status', rows.length ? '' : 'Todavía no hay partidas guardadas.');
  } catch { setStatus('save-status', 'El almacenamiento local no está disponible.', true); }
}

function flushSave() {
  if (!game) return queuedSave;
  const { hash, name } = rom;
  const bytes = game.snapshot();
  if (!bytes || equalBytes(bytes, lastSaved)) return queuedSave;
  lastSaved = bytes;
  queuedSave = queuedSave.catch(() => {}).then(async () => {
    try {
      await putSave({ hash, name, bytes });
      void refreshSaves();
    } catch {
      if (lastSaved === bytes) lastSaved = null;
      throw new Error('Falló el guardado local. Exporta tu SAV antes de cerrar.');
    }
  });
  return queuedSave;
}
function autoSave() {
  try { flushSave().catch(error => setStatus('game-status', error.message, true)); }
  catch { setStatus('game-status', 'No se pudo leer el guardado del juego.', true); }
}

async function start() {
  if (!rom || !ready || game || operating) return;
  operating = true;
  render();
  setStatus('game-status', 'Iniciando mGBA…');
  let core;
  try {
    if (globalThis.AudioContext) {
      audio = new AudioContext();
      audio.resume().catch(() => {});
    }
    releaseSave = await claimSave(rom.hash);
    const saved = await getSave(rom.hash);
    if (saved && imported && !equalBytes(saved.bytes, imported) &&
        !window.confirm('¿Reemplazar tu partida local por el SAV seleccionado? Se conservará un respaldo.')) {
      throw new Error('Importación cancelada. Selecciona el SAV otra vez para reintentar, o juega con la partida guardada.');
    }
    core = await openEmulator({
      canvas: $('screen'), rom: rom.bytes, audio, buttons: inputMask,
      onFrame: () => $('screen').dispatchEvent(new Event('consoleframe')),
      reportError: () => {
        paused = true;
        releaseInputs();
        render();
        setStatus('game-status', 'La emulación se detuvo. Exporta tu partida antes de cerrar.', true);
      },
    });
    if (imported || saved) core.restore(imported || saved.bytes);
    const baseline = core.snapshot();
    if (imported) {
      await putSave({ hash: rom.hash, name: rom.name, bytes: imported });
      void refreshSaves();
    }
    imported = null;
    lastSaved = baseline;
    game = core;
    paused = document.hidden;
    if (!paused) {
      game.resume();
      $('stage').focus({ preventScroll: true });
    }
    saveTimer = setInterval(autoSave, 3000);
    setStatus('game-status', rom.name + ' · Partida individual');
  } catch (error) {
    core?.close();
    if (audio) void audio.close().catch(() => {});
    audio = null;
    releaseSave?.();
    releaseSave = null;
    imported = null;
    setStatus('game-status', error.message || 'No se pudo iniciar mGBA.', true);
  } finally { operating = false; render(); }
}

async function stop() {
  if (!game || operating) return;
  operating = true;
  if (cable.active) cable.disconnect('Cerraste el juego.');
  render();
  game.pause();
  releaseInputs();
  clearInterval(saveTimer);
  try {
    await flushSave();
  } catch (error) {
    operating = false;
    paused = true;
    render();
    setStatus('game-status', error.message, true);
    saveTimer = setInterval(autoSave, 3000);
    return;
  }
  game.close();
  void video.stop('Cerraste el juego.');
  game = null;
  releaseSave?.();
  releaseSave = null;
  if (audio) void audio.close().catch(() => {});
  audio = null;
  paused = false;
  speed = 1;
  lastSaved = null;
  operating = false;
  render();
  setStatus('game-status', 'Juego cerrado.');
}

function togglePause(value) {
  if (!game || paused === value) return;
  releaseInputs();
  paused = value;
  if (paused) { game.pause(); autoSave(); }
  else {
    audio?.resume().catch(() => {});
    game.resume();
    $('stage').focus({ preventScroll: true });
  }
  render();
}

const room = configureRoom(() => rom, setStatus, video, cable);
$('rom').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || game || operating) return;
  const selection = ++selected;
  try {
    if (!/\.gba$/i.test(file.name) || file.size < 192 || file.size > 32 * 1024 * 1024) {
      throw new Error('Selecciona una ROM .gba válida de hasta 32 MiB.');
    }
    if (!globalThis.crypto?.subtle) throw new Error('Abre la página por HTTPS o localhost para calcular el hash.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0xb2] !== 0x96) throw new Error('El archivo no parece tener una cabecera GBA.');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (selection !== selected || game || operating) return;
    if (rom && rom.hash !== hash) void room.leave();
    rom = { bytes, hash, name: file.name.slice(0, -4) };
    imported = null;
    render();
    setStatus('game-status', ready ? 'ROM cargada. Si tienes un SAV, impórtalo antes de jugar.' : 'ROM cargada. El servidor necesita el motor mGBA WASM.');
  } catch (error) {
    if (selection === selected) setStatus('game-status', error.message, true);
  }
};
$('sav').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || !rom || game || operating) return;
  const current = rom;
  operating = true;
  render();
  try {
    if (!/\.(sav|srm)$/i.test(file.name) || !file.size || file.size > 1024 * 1024) {
      throw new Error('Selecciona un archivo .sav o .srm de hasta 1 MiB.');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (rom === current) imported = bytes;
    setStatus('game-status', file.name + ' listo para importar al iniciar.');
  } catch (error) { setStatus('game-status', error.message, true); }
  finally { operating = false; render(); }
};
$('play').onclick = start;
$('stop').onclick = stop;
$('pause').onclick = () => togglePause(!paused);
$('speed').onclick = () => {
  if (!game || operating || cable.active) return;
  speed = speed === 1 ? 2 : 1;
  game.setSpeed(speed);
  setStatus('game-status', speed === 2 ? 'Velocidad ×2 · audio silenciado' : rom.name + ' · Velocidad normal');
  render();
  $('stage').focus({ preventScroll: true });
};
$('export').onclick = () => {
  try {
    const bytes = game?.snapshot();
    if (!bytes) return setStatus('game-status', 'El juego todavía no ha generado una partida SAV.');
    downloadSave(rom.name, bytes);
  } catch { setStatus('game-status', 'No se pudo exportar la partida.', true); }
};
const gamePanel = $('juego');
function syncLargeView() {
  const large = document.fullscreenElement === gamePanel || gamePanel.classList.contains('expanded');
  if (large === gamePanel.classList.contains('is-large')) return;
  gamePanel.classList.toggle('is-large', large);
  $('remote-video').controls = !large;
  if (large) $('stage').focus({ preventScroll: true });
  else $('fullscreen').focus({ preventScroll: true });
}
$('fullscreen').onclick = async () => {
  const panel = gamePanel;
  if (panel.classList.contains('expanded')) {
    panel.classList.remove('expanded');
    syncLargeView();
    return;
  }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await panel.requestFullscreen();
  } catch {
    panel.classList.add('expanded');
  }
  syncLargeView();
};
document.addEventListener('fullscreenchange', syncLargeView);
$('screens').addEventListener('dblclick', () => {
  if (gamePanel.classList.contains('is-large')) void $('fullscreen').onclick();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && gamePanel.classList.contains('expanded')) {
    gamePanel.classList.remove('expanded');
    syncLargeView();
  }
});
$('settings-open').onclick = () => {
  togglePause(true);
  showBindings();
  $('settings').showModal();
};
$('settings').onclose = () => { assigning = null; setStatus('binding-status', ''); };
$('reset-bindings').onclick = () => { controls = { ...defaults }; assigning = null; storeBindings(); };
window.addEventListener('keydown', event => {
  if (assigning && event.code !== 'Escape') {
    event.preventDefault();
    const prior = Object.keys(controls).find(key => controls[key] === event.code);
    if (prior) controls[prior] = controls[assigning];
    controls[assigning] = event.code;
    assigning = null;
    setStatus('binding-status', 'Tecla asignada.');
    storeBindings();
  } else if (game && !paused && !$('settings').open && !event.target.closest?.('input, textarea, button, a, select') &&
             !event.ctrlKey && !event.altKey && !event.metaKey && Object.values(controls).includes(event.code)) {
    event.preventDefault();
    keyboard.add(event.code);
    if (!event.repeat) {
      const key = Object.keys(controls).find(name => controls[name] === event.code);
      if (key === 'a' || key === 'b') game.queuePress(masks[key]);
    }
  }
});
window.addEventListener('keyup', event => keyboard.delete(event.code));
window.addEventListener('blur', releaseInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (cable.active) releaseInputs();
    else togglePause(true);
  }
});
window.addEventListener('pagehide', autoSave);
for (const button of document.querySelectorAll('[data-key]')) {
  button.onpointerdown = event => {
    if (!game || paused || event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    touch.set(event.pointerId, button.dataset.key);
    if (button.dataset.key === 'a' || button.dataset.key === 'b') game.queuePress(masks[button.dataset.key]);
    button.classList.add('held');
  };
  const release = event => {
    touch.delete(event.pointerId);
    if (![...touch.values()].includes(button.dataset.key)) button.classList.remove('held');
  };
  button.onpointerup = release;
  button.onpointercancel = release;
  button.onlostpointercapture = release;
}
try {
  const saved = JSON.parse(localStorage.getItem('pokelink-controls') ?? '{}');
  for (const key of Object.keys(defaults)) if (typeof saved[key] === 'string') controls[key] = saved[key];
} catch { /* Default controls remain usable. */ }
showActionKeys();
drawLandscape($('landscape'));
void refreshSaves();
render();
engineAvailable().then(available => {
  ready = available;
  $('engine-indicator').textContent = ready ? 'Motor mGBA' : 'Motor pendiente';
  render();
});
navigator.serviceWorker?.register('/sw.js').catch(() => {});
