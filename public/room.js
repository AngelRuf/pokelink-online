export function configureRoom(getRom, setStatus, video, cable) {
  const $ = id => document.getElementById(id);
  const route = '/api/rooms';
  let session;
  let timer;
  let busy = false;

  async function request(path, options) {
    const response = await fetch(route + path, { ...options, signal: AbortSignal.timeout(8000) });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return data;
  }
  function render(data, rtt) {
    $('room-code').textContent = data.code;
    $('host-status').textContent = data.role === 'HOST' ? 'Tú · conectado' : 'Conectado';
    $('guest-status').textContent = data.role === 'JOIN' ? 'Tú · conectado' : data.guest ? 'Conectado' : 'Esperando';
    $('room-meta').textContent = (data.matchingRom ? 'Ambos en esta sala · ROM idéntica' : 'Esperando compañero') + (rtt ? ' · Servidor ' + rtt + ' ms' : '');
    $('room-entry').hidden = true;
    $('room-details').hidden = false;
    $('companion-screen').hidden = false;
    $('sharing').hidden = false;
    $('screens').classList.add('has-companion');
  }
  function clearRoom() {
    clearTimeout(timer);
    video.update(null, null);
    cable.update(null, null);
    session = null;
    $('room-entry').hidden = false;
    $('room-details').hidden = true;
    $('companion-screen').hidden = true;
    $('sharing').hidden = true;
    $('screens').classList.remove('has-companion');
  }
  function roomChannel(current, peerId, forCable = false) {
    if (!peerId) return null;
    const path = '/' + current.code;
    const headers = { Authorization: 'Bearer ' + current.token };
    return {
      id: peerId,
      async ice() {
        if (session !== current) throw new Error('La sala cambió.');
        const data = await request(path + '?ice=1', { headers });
        if (!data.iceServers) throw new Error('Tu compañero salió de la sala.');
        return data.iceServers;
      },
      send(message) {
        if (session !== current) return Promise.reject(new Error('La sala cambió.'));
        return request(path + (forCable ? '?cable=1' : ''), {
          method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(message),
        });
      },
      frame(id, jpeg) {
        if (session !== current) return Promise.reject(new Error('La sala cambió.'));
        const query = path + '?frame=' + encodeURIComponent(id);
        if (!jpeg) return request(query, { headers });
        return request(query, {
          method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ jpeg }),
        });
      },
    };
  }
  async function poll(current) {
    if (current !== session) return;
    const start = performance.now();
    try {
      const data = await request('/' + current.code + '?video=1&cable=1', { headers: { Authorization: 'Bearer ' + current.token } });
      if (current !== session) return;
      render(data, Math.max(1, Math.round(performance.now() - start)));
      video.update(data, roomChannel(current, data.peerId));
      cable.update(data, roomChannel(current, data.peerId, true));
      if (current.connectionLost) {
        current.connectionLost = false;
        setStatus('room-status', 'Conexión con la sala restablecida.');
      }
    } catch (error) {
      if (current !== session) return;
      if (error.status === 404) {
        clearRoom();
        setStatus('room-status', error.message, true);
        return;
      }
      current.connectionLost = true;
      $('host-status').textContent = 'Sin confirmar';
      $('guest-status').textContent = 'Sin confirmar';
      $('room-meta').textContent = '';
      setStatus('room-status', 'Conexión interrumpida. Reintentando…', true);
    }
    if (current === session) timer = setTimeout(() => poll(current), 2500);
  }
  async function enter(code) {
    if (busy || session) return;
    const rom = getRom();
    if (!rom) {
      setStatus('room-status', 'Selecciona tu ROM antes de abrir una sala.', true);
      return;
    }
    busy = true;
    try {
      const data = await request(code ? '/' + code + '/join' : '', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hash: rom.hash, version: 1 }),
      });
      session = data;
      if (getRom()?.hash !== rom.hash) {
        await leave();
        setStatus('room-status', 'Cambió la ROM. Vuelve a abrir la sala con el archivo actual.', true);
        return;
      }
      render(data);
      setStatus('room-status', '');
      poll(data);
    } catch (error) {
      setStatus('room-status', error.status ? error.message : 'No se pudo contactar al servidor de salas.', true);
    } finally { busy = false; }
  }
  async function leave() {
    const current = session;
    if (!current) return;
    clearRoom();
    setStatus('room-status', 'Saliste de la sala.');
    try {
      await request('/' + current.code, { method: 'DELETE', headers: { Authorization: 'Bearer ' + current.token }, keepalive: true });
    } catch { /* The server expires absent players. */ }
  }

  $('create').onclick = () => enter();
  $('join-form').onsubmit = event => {
    event.preventDefault();
    const value = $('invite').value.trim().toUpperCase();
    if (!/^[A-F0-9]{12}$/.test(value)) return setStatus('room-status', 'Escribe el código de 12 caracteres.', true);
    enter(value);
  };
  $('leave').onclick = leave;
  $('copy').onclick = async () => {
    if (!session) return;
    const link = new URL('/', location.href);
    link.searchParams.set('sala', session.code);
    link.hash = 'sala';
    try {
      await navigator.clipboard.writeText(link.href);
      setStatus('room-status', 'Enlace copiado.');
    } catch {
      setStatus('room-status', 'Comparte este enlace: ' + link.href);
    }
  };
  window.addEventListener('pagehide', event => { if (!event.persisted) void leave(); });
  const invite = new URL(location.href).searchParams.get('sala');
  if (invite && /^[a-f0-9]{12}$/i.test(invite)) {
    $('invite').value = invite.toUpperCase();
    $('create').hidden = true;
    $('join-form').querySelector('button').textContent = 'Unirme a la sala invitada';
  }
  return { leave };
}
