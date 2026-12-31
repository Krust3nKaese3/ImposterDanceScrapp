/*
 * jsdom-Fenster und Mock-Bridge für den Spielablauf.
 * Bildet OpenScr-main nach: sendBinary nimmt { to, bytes, id },
 * onBinary liefert { id, from, bytes }, Browser-Gast ohne storage/audio/songHistory.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SCRIPTS = ['players.js', 'announce.js', 'audio.js', 'logic.js', 'sources.js', 'history.js', 'addons.js', 'app.js'];

function createAudioContext() {
  function AudioContext() {
    this.currentTime = 0;
    this.state = 'suspended';
    this.destination = {};
    this.started = [];
  }
  AudioContext.prototype.resume = function () {
    this.state = 'running';
    return Promise.resolve();
  };
  AudioContext.prototype.decodeAudioData = function () {
    const samples = new Float32Array(16000 * 12);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 18) * 0.2;
    return Promise.resolve({
      duration: 12,
      sampleRate: 16000,
      numberOfChannels: 1,
      length: samples.length,
      getChannelData: function () { return samples; }
    });
  };
  AudioContext.prototype.createBuffer = function (channels, length, rate) {
    const data = new Float32Array(length);
    return {
      numberOfChannels: channels,
      length: length,
      sampleRate: rate,
      duration: length / rate,
      getChannelData: function () { return data; }
    };
  };
  AudioContext.prototype.createBufferSource = function () {
    const ctx = this;
    return {
      buffer: null,
      connect() {},
      start(when) { ctx.started.push({ when: when, rate: this.buffer && this.buffer.sampleRate }); },
      stop() {}
    };
  };
  return AudioContext;
}

function createRoom() {
  const peers = new Map();
  let hostId = '';
  let roomCode = '';
  let lastBroadcast = null;
  const held = new Map();

  function roster() {
    return Array.from(peers.values()).map((peer) => ({
      id: peer.id,
      name: peer.name,
      host: peer.id === hostId,
      connected: peer.connected !== false
    }));
  }

  function emitPlayers() {
    const snap = { players: roster(), roomCode: roomCode };
    peers.forEach((peer) => {
      if (peer.connected === false) return;
      peer.emit('players', Object.assign({}, snap, { selfId: peer.id }));
    });
  }

  function deliver(to, from, data) {
    const peer = peers.get(to);
    if (!peer || peer.connected === false) {
      const queue = held.get(to) || [];
      queue.push({ from: from, data: data });
      held.set(to, queue);
      return;
    }
    peer.emit('message', { from: from, data: data });
  }

  function deliverBinary(to, from, payload) {
    const peer = peers.get(to);
    if (!peer || peer.connected === false) return;
    peer.emit('binaryProgress', { id: payload.id, from: from, received: 1, total: 1 });
    peer.emit('binary', { id: payload.id, from: from, bytes: payload.bytes });
  }

  return {
    peers: peers,
    get lastBroadcast() { return lastBroadcast; },
    host(peer) {
      hostId = peer.id;
      roomCode = 'K7QP';
      peer.connected = true;
      peers.set(peer.id, peer);
      emitPlayers();
      return {
        roomCode: roomCode,
        qrPayload: 'openscr-mp://join',
        gameUrl: 'http://192.168.1.20:38421/g/abcd/',
        playerId: peer.id,
        players: roster()
      };
    },
    join(peer) {
      peer.connected = true;
      peers.set(peer.id, peer);
      const queued = held.get(peer.id) || [];
      held.delete(peer.id);
      emitPlayers();
      if (lastBroadcast) peer.emit('message', { from: hostId, data: lastBroadcast });
      queued.forEach((item) => peer.emit('message', item));
      return { roomCode: roomCode, qrPayload: '', playerId: peer.id, players: roster() };
    },
    leave(id) {
      const peer = peers.get(id);
      if (peer) peer.connected = false;
      emitPlayers();
    },
    drop(id) {
      peers.delete(id);
      emitPlayers();
    },
    rejoin(peer) {
      peer.connected = true;
      peers.set(peer.id, peer);
      emitPlayers();
      if (lastBroadcast) peer.emit('message', { from: hostId, data: lastBroadcast });
    },
    send(from, data, to) {
      if (to) deliver(to, from, data);
      else if (from !== hostId) deliver(hostId, from, data);
    },
    broadcast(from, data) {
      lastBroadcast = data;
      peers.forEach((peer) => {
        if (peer.id === from) return;
        deliver(peer.id, from, data);
      });
    },
    sendBinary(from, opts) {
      const bytes = opts.bytes instanceof Uint8Array ? opts.bytes : new Uint8Array(opts.bytes || []);
      if (bytes.length > 256 * 1024) return Promise.reject(new Error('Binärdaten sind zu groß (höchstens 256 KiB).'));
      const id = String(opts.id || '');
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) return Promise.reject(new Error('Kennung ist ungültig.'));
      const targets = opts.to ? [opts.to] : Array.from(peers.keys()).filter((pid) => pid !== from);
      targets.forEach((to) => deliverBinary(to, from, { id: id, bytes: bytes }));
      return Promise.resolve({ id: id, chunks: 1, byteLength: bytes.length });
    },
    codes() {
      return { roomCode: roomCode, qrPayload: 'openscr-mp://join', gameUrl: 'http://192.168.1.20:38421/g/abcd/' };
    }
  };
}

function createPeer(room, spec) {
  const handlers = { message: [], binary: [], binaryProgress: [], players: [], joinRequest: [], hostAway: [] };
  const peer = {
    id: spec.id,
    name: spec.name || spec.id,
    guest: spec.guest === true,
    connected: false,
    emit(kind, payload) {
      (handlers[kind] || []).forEach((fn) => fn(payload));
    }
  };
  const historyLog = spec.historyLog || [];
  const store = spec.storage || {};
  const bridge = {
    guest: spec.guest === true,
    storage: spec.guest ? null : {
      get(key) { return Promise.resolve(store[key] || null); },
      set(key, value) { store[key] = String(value); return Promise.resolve(); },
      remove(key) { delete store[key]; return Promise.resolve(); }
    },
    players: {
      list: async () => (spec.directory || []).map((row) => ({ id: row.id, name: row.name, tag: row.tag })),
      add: async (input) => {
        const row = { id: 'p_' + String(input.name).toLowerCase(), name: input.name, tag: input.tag };
        spec.directory = (spec.directory || []).concat([row]);
        return row;
      }
    },
    clipboard: spec.guest ? undefined : { setString: async () => ({ ok: true }) },
    keepAwake: {
      acquire: async () => ({ on: spec.guest ? false : true }),
      release: async () => ({ on: false })
    },
    screen: { keepAwake: async () => ({ on: true }) },
    songHistory: spec.guest ? undefined : {
      add: async (payload) => { historyLog.push(payload); return { ok: true }; },
      list: async () => spec.foreignSongs || [],
      sources: async () => spec.foreignSources || [],
      clear: async () => ({ ok: true })
    },
    files: spec.guest ? undefined : {
      pickAudio: async () => spec.pickedFiles || []
    },
    audio: spec.guest ? undefined : {
      cut: spec.audioCut === false ? undefined : async (opts) => {
        if (spec.cutFails) throw new Error('Hermes liefert buildClip nur als Bytecode.');
        const A = require('../audio.js');
        const seconds = Math.round((opts.durationMs || 10000) / 1000);
        const pcm = new Int16Array(16000 * Math.max(seconds, 12));
        for (let i = 0; i < pcm.length; i += 1) pcm[i] = Math.round(Math.sin(i / 12) * 5000);
        const start = Math.round(((opts.startMs || 0) / 1000) * 16000);
        const bytes = A.clipFromPcm(pcm, 16000, start, seconds, 16000);
        return { bytes: bytes, durationMs: opts.durationMs, byteLength: bytes.length };
      },
      schedulePlay: async (opts) => {
        peer.lastPlay = {
          startAtMs: opts.startAtMs,
          durationMs: opts.durationMs,
          bytes: opts.bytes,
          rate: opts.bytes && opts.bytes.length >= 8 ? new DataView(opts.bytes.buffer, opts.bytes.byteOffset, opts.bytes.byteLength).getUint32(4, true) : 0
        };
        return { started: true };
      },
      stop: async () => ({ stopped: true })
    },
    net: spec.guest ? undefined : {
      fetch: async () => ({ ok: true, status: 200, encoding: 'text', body: '', byteLength: 0 })
    },
    multiplayer: {
      host: async () => room.host(peer),
      join: async () => room.join(peer),
      resume: async () => {
        if (spec.autoResume === 'guest' || (peer.connected === false && spec.roleHint === 'guest')) {
          if (spec.roleHint === 'guest' && peersHas(room, peer.id)) room.rejoin(peer);
          else room.join(peer);
          return { role: 'guest', roomCode: 'K7QP', selfId: peer.id, players: [], status: 'ready' };
        }
        if (spec.autoResume === 'host') {
          room.host(peer);
          return { role: 'host', roomCode: 'K7QP', selfId: peer.id, players: [], status: 'ready' };
        }
        return null;
      },
      send: async (data, opts) => { room.send(peer.id, data, opts && opts.to); return { seq: 1 }; },
      broadcast: async (data) => { room.broadcast(peer.id, data); return { seq: 1 }; },
      sendBinary: spec.binary === false ? undefined : (opts) => room.sendBinary(peer.id, opts || {}),
      onMessage(cb) { handlers.message.push(cb); return () => {}; },
      onBinary(cb) { handlers.binary.push(cb); return () => {}; },
      onBinaryProgress(cb) { handlers.binaryProgress.push(cb); return () => {}; },
      onPlayersChanged(cb) { handlers.players.push(cb); return () => {}; },
      onJoinRequest(cb) { handlers.joinRequest.push(cb); return () => {}; },
      onHostAway(cb) { handlers.hostAway.push(cb); return () => {}; },
      onResumed() { return () => {}; },
      codes: async () => room.codes(),
      qrDataUrl: async (text) => 'data:image/png;base64,' + Buffer.from(String(text)).toString('base64'),
      live: async () => ({ role: spec.guest ? 'guest' : 'host' }),
      endRoom: async () => ({ ended: true }),
      approveJoin: async () => ({ approved: true }),
      denyJoin: async () => ({ denied: true }),
      showQr: async () => room.codes()
    }
  };
  if (spec.binary === false) delete bridge.multiplayer.sendBinary;
  if (spec.guest) {
    delete bridge.audio;
    delete bridge.files;
    delete bridge.songHistory;
    bridge.storage = null;
  }
  peer.bridge = bridge;
  peer.historyLog = historyLog;
  peer.spec = spec;
  return peer;
}

function peersHas(room, id) {
  return room.peers.has(id);
}

function loadApp(peer, extras) {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const AudioContext = createAudioContext();
  const dom = new JSDOM(html, {
    url: 'https://imposter.local/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.AudioContext = AudioContext;
  window.webkitAudioContext = AudioContext;
  window.OpenScrBridge = peer.bridge;
  window.EveryAppBridge = peer.bridge;
  if (extras && extras.roster) window.OpenScrRoster = extras.roster;
  if (extras && extras.qr) window.OpenScrQr = extras.qr;
  window.navigator.wakeLock = { request: async () => ({ release() {} }) };
  SCRIPTS.forEach((file) => {
    window.eval(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  });
  window.__peer = peer;
  window.__dom = dom;
  return window;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(label, fn, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < (timeoutMs || 2500)) {
    const value = fn();
    if (value) return value;
    await wait(20);
  }
  throw new Error('Zeitüberschreitung: ' + label);
}

function click(win, act, id) {
  const nodes = Array.from(win.document.querySelectorAll('[data-act]'));
  const button = nodes.find((node) => node.dataset.act === act && (id == null || node.dataset.id === String(id)));
  if (!button) {
    throw new Error('Knopf fehlt: ' + act + (id ? ' ' + id : '') + ' html=' + win.document.getElementById('app').innerHTML.slice(0, 280));
  }
  button.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
}

function rosterStub() {
  let handlers = {};
  let model = {};
  return {
    attach(el, next) { handlers = next || {}; this.el = el; },
    setModel(next) {
      model = next || {};
      if (!this.el) return;
      const seated = (model.seated || []).map((seat) => {
        const mine = seat.claimable && !seat.connected
          ? '<button type="button" data-roster="mine" data-id="' + seat.id + '">Ich</button>'
          : '';
        return '<div class="orl-person' + (seat.self ? ' orl-self' : '') + '"><span>' + seat.label + '</span>' + mine + '</div>';
      }).join('');
      const picks = (model.directory || []).map((row) => '<button type="button" data-roster="pick" data-id="' + row.id + '">' + row.label + '</button>').join('');
      this.el.innerHTML = picks + seated
        + '<button type="button" data-roster="start"' + (model.startDisabled ? ' disabled' : '') + '>' + (model.startLabel || 'Start') + '</button>';
      this.el.querySelectorAll('[data-roster]').forEach((button) => {
        button.addEventListener('click', () => {
          const act = button.dataset.roster;
          if (act === 'pick' && handlers.onPick) handlers.onPick(button.dataset.id);
          if (act === 'mine' && handlers.onMine) handlers.onMine(button.dataset.id);
          if (act === 'start' && handlers.onStart) handlers.onStart();
        });
      });
    }
  };
}

module.exports = {
  createRoom: createRoom,
  createPeer: createPeer,
  loadApp: loadApp,
  wait: wait,
  waitFor: waitFor,
  click: click,
  rosterStub: rosterStub
};
