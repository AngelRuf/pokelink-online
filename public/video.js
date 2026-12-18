const canShare = () => typeof RTCPeerConnection !== 'undefined' &&
  typeof HTMLCanvasElement.prototype.captureStream === 'function';
const VIDEO_FPS = 30;
const VIDEO_SCALE = 4;
const PREVIEW_INTERVAL = 350;
const CABLE_LABEL = 'pokelink-video-cable-v1';

function captureConsole(canvas) {
  const output = document.createElement('canvas');
  output.width = canvas.width * VIDEO_SCALE;
  output.height = canvas.height * VIDEO_SCALE;
  const context = output.getContext('2d', { alpha: false });
  const draw = () => {
    context.imageSmoothingEnabled = false;
    context.drawImage(canvas, 0, 0, output.width, output.height);
  };
  draw();
  const stream = output.captureStream(VIDEO_FPS);
  let frameId;
  let nextFrame = 0;
  let dirty = false;
  const markDirty = () => { dirty = true; };
  canvas.addEventListener('consoleframe', markDirty);
  function tick(time) {
    if (dirty && time >= nextFrame) {
      dirty = false;
      draw();
      nextFrame = Math.max(nextFrame + 1000 / VIDEO_FPS, time);
    }
    frameId = requestAnimationFrame(tick);
  }
  frameId = requestAnimationFrame(tick);
  return {
    stream,
    stop() {
      cancelAnimationFrame(frameId);
      canvas.removeEventListener('consoleframe', markDirty);
    },
  };
}

async function tuneVideo(sender, cableActive) {
  try {
    const parameters = sender.getParameters();
    if (!parameters.encodings?.length) return;
    parameters.encodings[0].maxBitrate = cableActive ? 900_000 : 2_000_000;
    parameters.encodings[0].maxFramerate = VIDEO_FPS;
    parameters.degradationPreference = 'maintain-framerate';
    await sender.setParameters(parameters);
  } catch { /* Browsers can negotiate with their default video encoder settings. */ }
}

export function waitForIce(pc, signal, failure = 'No se pudo establecer una ruta de video.') {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', change);
      signal.removeEventListener('abort', abort);
    };
    const change = () => {
      if (pc.iceGatheringState === 'complete') { cleanup(); resolve(); }
    };
    const abort = () => { cleanup(); reject(signal.reason); };
    const timer = setTimeout(() => {
      cleanup();
      if (pc.localDescription?.sdp.includes('a=candidate:')) resolve();
      else reject(new Error(failure));
    }, 7000);
    pc.addEventListener('icegatheringstatechange', change);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    else change();
  });
}

export function configureVideo({ canvas, remote, frame, placeholder, share, view, hide, status, isPlaying }) {
  let channel;
  let sender;
  let receiver;
  let latestOffer;
  let imageUrl;
  let follow = false;
  let reopenUntil = 0;
  let dismissedOffer;
  let cableActive = false;

  const close = connection => {
    if (!connection) return;
    clearTimeout(connection.timer);
    connection.abort.abort();
    connection.pc?.close();
    connection.capture?.stop();
    connection.stream?.getTracks().forEach(track => track.stop());
  };

  function refresh() {
    share.disabled = !channel || (!sender && !isPlaying());
    share.textContent = sender ? 'Dejar de compartir' : 'Compartir mi pantalla';
    view.hidden = !latestOffer || Boolean(receiver) || latestOffer.id === dismissedOffer;
    hide.hidden = !receiver;
  }

  function closeReceiver() {
    const previous = receiver;
    receiver = null;
    if (previous && follow) reopenUntil = performance.now() + 15_000;
    close(previous);
    remote.srcObject = null;
    remote.hidden = true;
    frame.hidden = true;
    frame.removeAttribute('src');
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
    placeholder.hidden = false;
    refresh();
  }

  async function stop(note = '') {
    const previous = sender;
    sender = null;
    close(previous);
    refresh();
    if (note) status(note);
    if (previous?.published) {
      try {
        await previous.published;
        await previous.channel.send({ type: 'stop', id: previous.id });
      } catch { /* An absent room will discard its signaling on expiry. */ }
    }
  }

  function watch(pc, connection, outbound) {
    const active = () => (outbound ? sender : receiver) === connection;
    const failed = () => {
      if (!active()) return;
      if (outbound) {
        void stop('El video en vivo se interrumpió. Abriendo la vista por imágenes…').then(() => {
          if (!sender && channel?.id === connection.channel.id && isPlaying()) void start(true);
        });
      }
      else {
        closeReceiver();
        status('El video en vivo se interrumpió. Esperando una nueva transmisión…');
        requestPreview(connection);
      }
    };
    if (!outbound) connection.timer = setTimeout(failed, 35_000);
    pc.onconnectionstatechange = () => {
      if (!active()) return;
      if (pc.connectionState === 'connected') {
        if (connection.rtpSender) void tuneVideo(connection.rtpSender, cableActive);
        clearTimeout(connection.timer);
        status(outbound ? 'Compartiendo tu consola en vivo.' : 'Viendo la consola de tu compañero en vivo.');
      } else if (pc.connectionState === 'failed') failed();
      else if (pc.connectionState === 'disconnected') {
        clearTimeout(connection.timer);
        connection.timer = setTimeout(failed, 8000);
      }
    };
    return failed;
  }

  function requestPreview(connection) {
    void connection.channel.send({
      type: 'fallback', id: connection.id, peer: connection.channel.id,
    }).catch(() => {});
  }

  async function start(forcePreview = false) {
    if (sender || !channel || !isPlaying()) return;
    const connection = { channel, id: crypto.randomUUID(), abort: new AbortController() };
    sender = connection;
    refresh();
    status('Preparando la transmisión de tu consola…');
    try {
      const live = !forcePreview && canShare();
      const iceServers = live ? await connection.channel.ice() : [];
      if (sender !== connection) return;
      if (!live) {
        connection.preview = true;
        connection.published = connection.channel.send({
          type: 'offer', id: connection.id, peer: connection.channel.id, preview: true,
        });
        await connection.published;
        if (sender === connection) status('Vista por imágenes lista. Tu compañero puede abrirla.');
        return;
      }
      connection.capture = captureConsole(canvas);
      connection.stream = connection.capture.stream;
      const pc = connection.pc = new RTCPeerConnection({ iceServers });
      connection.cablePipe = pc.createDataChannel(CABLE_LABEL, { ordered: true });
      connection.fail = watch(pc, connection, true);
      const [track] = connection.stream.getVideoTracks();
      track.contentHint = 'motion';
      const rtpSender = connection.rtpSender = pc.addTrack(track, connection.stream);
      await pc.setLocalDescription(await pc.createOffer());
      await tuneVideo(rtpSender, cableActive);
      await waitForIce(pc, connection.abort.signal);
      if (sender !== connection) return;
      connection.published = connection.channel.send({
        type: 'offer', id: connection.id, peer: connection.channel.id, sdp: pc.localDescription.sdp,
      });
      await connection.published;
      if (sender === connection && pc.connectionState !== 'connected') status('Esperando que tu compañero abra el video…');
    } catch {
      if (sender !== connection) return;
      await stop(forcePreview ? 'No se pudo compartir la consola.' : 'Preparando la vista por imágenes…');
      if (!forcePreview && !sender && channel?.id === connection.channel.id) void start(true);
    }
  }

  function publishFrames(connection) {
    if (connection.pumping) return;
    connection.pumping = true;
    const tick = async () => {
      if (sender !== connection || !connection.watched) {
        connection.pumping = false;
        return;
      }
      const started = performance.now();
      try {
        for (const quality of [.82, .65, .5]) {
          const jpeg = canvas.toDataURL('image/jpeg', quality).split(',')[1];
          if (jpeg && jpeg.length <= 24_000) {
            await connection.channel.frame(connection.id, jpeg);
            break;
          }
        }
      } catch { /* The next update replaces this frame. */ }
      if (sender === connection) connection.timer = setTimeout(tick, Math.max(30, PREVIEW_INTERVAL - (performance.now() - started)));
    };
    void tick();
  }

  async function showFrames(connection) {
    await connection.channel.send({
      type: 'answer', id: connection.id, peer: connection.channel.id, preview: true,
    });
    const tick = async () => {
      if (receiver !== connection) return;
      const started = performance.now();
      try {
        const { jpeg } = await connection.channel.frame(connection.id);
        if (receiver !== connection) return;
        if (jpeg && jpeg !== connection.lastImage) {
          const bytes = Uint8Array.from(atob(jpeg), character => character.charCodeAt(0));
          const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
          frame.src = url;
          if (imageUrl) URL.revokeObjectURL(imageUrl);
          imageUrl = url;
          connection.lastImage = jpeg;
          frame.hidden = false;
          placeholder.hidden = true;
          status('Vista por imágenes. El video en vivo necesita una conexión WebRTC.');
        } else if (!jpeg && imageUrl) {
          frame.hidden = true;
          placeholder.hidden = false;
          connection.lastImage = null;
          status('Esperando una nueva imagen de la consola…');
        }
      } catch { /* Presence polling handles a closed room or a replaced offer. */ }
      if (receiver === connection) connection.timer = setTimeout(tick, Math.max(30, PREVIEW_INTERVAL - (performance.now() - started)));
    };
    void tick();
  }

  async function receive(offer) {
    const connection = { channel, id: offer.id, preview: offer.preview, abort: new AbortController() };
    receiver = connection;
    refresh();
    status('Conectando con el video de tu compañero…');
    try {
      if (connection.preview) {
        await showFrames(connection);
        return;
      }
      const iceServers = await connection.channel.ice();
      if (receiver !== connection) return;
      const pc = connection.pc = new RTCPeerConnection({ iceServers });
      pc.ondatachannel = ({ channel: pipe }) => {
        if (receiver === connection && pipe.label === CABLE_LABEL) connection.cablePipe = pipe;
        else pipe.close();
      };
      watch(pc, connection, false);
      pc.ontrack = event => {
        if (receiver !== connection) return;
        remote.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        remote.hidden = false;
        placeholder.hidden = true;
        remote.play().catch(() => status('Pulsa reproducir en el video de tu compañero.'));
      };
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await waitForIce(pc, connection.abort.signal);
      if (receiver !== connection) return;
      await connection.channel.send({
        type: 'answer', id: offer.id, peer: connection.channel.id, sdp: pc.localDescription.sdp,
      });
    } catch {
      if (receiver === connection) {
        closeReceiver();
        if (connection.preview) status('No se pudo abrir la pantalla del compañero.');
        else {
          status('Esperando la vista por imágenes…');
          requestPreview(connection);
        }
      }
    }
  }

  function update(data, transport) {
    if (transport?.id !== channel?.id) {
      follow = false;
      dismissedOffer = undefined;
      void stop();
      closeReceiver();
      status('');
    }
    channel = transport;
    latestOffer = data?.offer;
    placeholder.textContent = latestOffer ? 'La pantalla está disponible. Pulsa Ver pantalla del compañero.' :
      'Esperando que tu compañero comparta su consola.';
    if (receiver && receiver.id !== latestOffer?.id) closeReceiver();
    if (sender?.preview) {
      const watched = data?.answer?.id === sender.id && data.answer.preview === true;
      if (watched && !sender.watched) status('Compartiendo imágenes de tu consola.');
      if (!watched && sender.watched) status('Tu compañero cerró la vista.');
      sender.watched = watched;
      if (watched) publishFrames(sender);
    } else if (sender?.pc && data?.answer?.id === sender.id && data.answer.type === 'fallback') {
      sender.fail();
    } else if (sender?.pc && data?.answer?.id === sender.id && !sender.answering) {
      const current = sender;
      current.answering = true;
      current.timer = setTimeout(current.fail, 20_000);
      void current.pc.setRemoteDescription({ type: 'answer', sdp: data.answer.sdp }).catch(current.fail);
    } else if (sender?.pc && sender.answering && data?.answer?.id !== sender.id) {
      const current = sender;
      void stop('Tu compañero cerró la vista.').then(() => {
        if (!sender && channel?.id === current.channel.id && isPlaying()) void start();
      });
    }
    if (follow && latestOffer && !receiver && latestOffer.id !== follow && performance.now() < reopenUntil) {
      follow = latestOffer.id;
      void receive(latestOffer);
    }
    refresh();
  }

  share.onclick = () => sender ? stop('Dejaste de compartir tu pantalla.') : start();
  hide.onclick = () => {
    const previous = receiver;
    follow = false;
    if (previous && !previous.preview) dismissedOffer = previous.id;
    closeReceiver();
    if (previous) {
      void previous.channel.send({ type: 'unview', id: previous.id }).catch(() => {});
    }
    status('Cerraste el video del compañero.');
  };
  view.onclick = () => {
    if (channel && latestOffer && !receiver && latestOffer.id !== dismissedOffer) {
      follow = latestOffer.id;
      void receive(latestOffer);
    }
  };
  return {
    update, refresh, stop,
    setCableActive(active) {
      if (active === cableActive) return;
      cableActive = active;
      if (sender?.rtpSender) void tuneVideo(sender.rtpSender, active);
    },
    getCablePipes() {
      return [sender?.cablePipe, receiver?.cablePipe].filter(pipe => pipe?.readyState === 'open');
    },
  };
}
