'use strict';

const { describe, it } = require('node:test');
const assert = require('assert');
const A = require('../audio.js');
const H = require('./harness.js');

const DIRECTORY = [
  { id: 'ada', name: 'Ada', tag: 'AAA' },
  { id: 'bea', name: 'Bea', tag: 'BBB' },
  { id: 'cem', name: 'Cem', tag: 'CCC' }
];

function pcmTrack() {
  const pcm = new Int16Array(16000 * 12);
  for (let i = 0; i < pcm.length; i += 1) pcm[i] = Math.round(Math.sin(i / 14) * 6000);
  return pcm;
}

async function bootTable(options) {
  const opts = options || {};
  const room = H.createRoom();
  const historyLog = [];
  const hostPeer = H.createPeer(room, {
    id: 'host-1',
    name: 'Host',
    directory: DIRECTORY.slice(),
    historyLog: historyLog,
    autoResume: null,
    cutFails: opts.cutFails === true,
    binary: opts.binary !== false,
    foreignSongs: [{ title: 'Fremd', artist: 'Band', source: 'songraten', sourceName: 'Song raten', playedAt: 1 }],
    foreignSources: [{ source: 'songraten', sourceName: 'Song raten', count: 1 }]
  });
  const guestPeer = H.createPeer(room, {
    id: 'guest-app',
    name: 'Bea',
    directory: DIRECTORY.slice(),
    autoResume: 'guest',
    roleHint: 'guest'
  });
  const browserPeer = H.createPeer(room, {
    id: 'guest-web',
    name: 'Cem',
    guest: true,
    directory: DIRECTORY.slice(),
    autoResume: 'guest',
    roleHint: 'guest',
    binary: opts.binary !== false
  });
  const roster = H.rosterStub();
  const host = H.loadApp(hostPeer, { roster: roster });
  await H.wait(30);
  await host.OpenScrBridge.multiplayer.host({ name: 'Host', maxPlayers: 16 });
  host.ImposterDance.state.role = 'host';
  host.ImposterDance.state.selfDevice = 'host-1';
  const guest = H.loadApp(guestPeer, { roster: H.rosterStub() });
  const browser = H.loadApp(browserPeer, { roster: H.rosterStub() });
  await H.waitFor('host lobby', () => host.ImposterDance && host.ImposterDance.state.directory.length === 3);
  await H.waitFor('gast bereit', () => guest.ImposterDance && guest.ImposterDance.state.role === 'guest');
  await H.waitFor('browser bereit', () => browser.ImposterDance && browser.ImposterDance.state.role === 'guest');
  return { room, host, guest, browser, hostPeer, guestPeer, browserPeer, historyLog };
}

async function seatAndClaim(table) {
  const host = table.host;
  host.ImposterDance.state.directory = DIRECTORY.slice();
  DIRECTORY.forEach((row) => {
    if (!host.ImposterDance.state.seated.some((item) => item.id === row.id)) {
      host.ImposterDance.state.seated.push({ id: row.id, name: row.name, tag: row.tag });
    }
  });
  host.ImposterDance.state.role = 'host';
  host.ImposterDance.state.selfDevice = 'host-1';
  host.ImposterDance.state.claims.ada = 'host-1';
  host.ImposterDance.state.myPid = 'ada';
  table.guest.ImposterDance.state.myPid = 'bea';
  table.guest.OpenScrBridge.multiplayer.send({ t: 'seat', pid: 'bea', name: 'Bea', tag: 'BBB' });
  table.browser.ImposterDance.state.myPid = 'cem';
  table.browser.OpenScrBridge.multiplayer.send({ t: 'seat', pid: 'cem', name: 'Cem', tag: 'CCC' });
  await H.waitFor('claims', () => {
    const claims = host.ImposterDance.state.claims;
    return claims.ada && claims.bea === 'guest-app' && claims.cem === 'guest-web';
  });
}

function addMp3(host) {
  const pcm = pcmTrack();
  host.ImposterDance.state.tracks = [{
    id: 't1',
    name: 'Nacht.mp3',
    sourceId: 'local-mp3',
    bytes: null,
    item: { id: 't1', title: 'Nacht.mp3', pcm: pcm, rate: 16000, seconds: 12, bytes: new Uint8Array(64) },
    seconds: 12,
    start: 0,
    random: false
  }];
  host.ImposterDance.state.danceSeconds = 10;
  host.ImposterDance.state.legacyAudio = true;
}

function addSourceTrack(host) {
  host.ImposterDance.registerMusicSource({
    id: 'demo-ton',
    name: 'Testton',
    icon: '♪',
    search() { return [{ id: 'ton-a', title: 'Ton A', artist: 'Studio', seconds: 12 }]; },
    getClip(item, startSec, durationSec) {
      const rate = 16000;
      const count = Math.round(durationSec * rate);
      const pcm = new Int16Array(count);
      for (let i = 0; i < count; i += 1) pcm[i] = Math.round(Math.sin((i + startSec * rate) / 16) * 4500);
      return { pcm: pcm, sampleRate: rate, item: item };
    }
  });
  host.ImposterDance.state.sourceId = 'demo-ton';
  host.ImposterDance.state.tracks = [{
    id: 'q1',
    name: 'Ton A',
    sourceId: 'demo-ton',
    item: { id: 'ton-a', title: 'Ton A', artist: 'Studio', seconds: 12 },
    seconds: 12,
    start: 0,
    random: false
  }];
  host.ImposterDance.state.danceSeconds = 10;
  host.ImposterDance.state.legacyAudio = true;
}

async function readyAll(table) {
  await H.waitFor('clips da', () => (
    table.host.ImposterDance.state.clipBytes
    && table.guest.ImposterDance.state.clipBytes
    && table.browser.ImposterDance.state.clipBytes
  ), 4000);
  [table.host, table.guest, table.browser].forEach((win) => {
    const button = win.document.querySelector('[data-act="unlock"]');
    if (button) button.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    else win.ImposterDance.unlockAudio();
  });
  await H.wait(30);
}

async function voteAll(table) {
  const host = table.host.ImposterDance.state;
  const imposter = host.match.imposterId;
  const ids = host.match.players.map((player) => player.id);
  const targetFor = (id) => (id === imposter ? ids.find((other) => other !== id) : imposter);
  table.host.ImposterDance.state.myPid = 'ada';
  table.guest.ImposterDance.state.myPid = 'bea';
  table.browser.ImposterDance.state.myPid = 'cem';
  table.host.document.querySelector('[data-act="suspect"][data-id="' + targetFor('ada') + '"]').dispatchEvent(
    new table.host.MouseEvent('click', { bubbles: true })
  );
  table.guest.document.querySelector('[data-act="suspect"][data-id="' + targetFor('bea') + '"]').dispatchEvent(
    new table.guest.MouseEvent('click', { bubbles: true })
  );
  table.browser.document.querySelector('[data-act="suspect"][data-id="' + targetFor('cem') + '"]').dispatchEvent(
    new table.browser.MouseEvent('click', { bubbles: true })
  );
  await H.waitFor('reveal', () => table.host.ImposterDance.state.screen === 'reveal');
}

describe('Spielablauf mit drei Handys', () => {
  it('spielt Lobby, MP3, Clip, Imposter, Start, Abstimmung und nächste Runde', async () => {
    const table = await bootTable();
    await seatAndClaim(table);
    addMp3(table.host);
    table.host.ImposterDance.state.screen = 'library';
    await table.host.ImposterDance.prepareRound();
    await H.waitFor('bereit', () => table.host.ImposterDance.state.screen === 'ready' || table.host.ImposterDance.state.screen === 'dance');
    await readyAll(table);
    await H.waitFor('tanz', () => table.host.ImposterDance.state.match.phase === 'dance', 4000);
    assert.strictEqual(table.guest.ImposterDance.state.screen, 'dance');
    assert.strictEqual(table.browser.ImposterDance.state.screen, 'dance');

    const hostClip = table.host.ImposterDance.state.clipBytes;
    const guestClip = table.guest.ImposterDance.state.clipBytes;
    const browserClip = table.browser.ImposterDance.state.clipBytes;
    assert.ok(hostClip && guestClip && browserClip);
    assert.strictEqual(hostClip.length, 160012);
    assert.strictEqual(guestClip.length, hostClip.length);
    assert.strictEqual(browserClip.length, hostClip.length);
    const clips = [
      { id: 'ada', bytes: hostClip },
      { id: 'bea', bytes: guestClip },
      { id: 'cem', bytes: browserClip }
    ];
    const imposterId = table.host.ImposterDance.state.match.imposterId;
    const song = clips.find((row) => row.id !== imposterId).bytes;
    const odd = clips.find((row) => row.id === imposterId).bytes;
    assert.notDeepStrictEqual(Array.from(odd), Array.from(song));
    clips.filter((row) => row.id !== imposterId).forEach((row) => {
      assert.deepStrictEqual(Array.from(row.bytes), Array.from(song));
    });
    assert.ok(A.rms(A.parseClip(odd).samples.subarray(0, 4000)) > 20);
    assert.strictEqual(A.parseClip(song).rate, 16000);

    assert.ok(table.hostPeer.lastPlay);
    assert.strictEqual(table.hostPeer.lastPlay.rate, 16000);
    assert.ok(table.historyLog.length >= 1);

    await H.waitFor('abstimmung', () => table.host.ImposterDance.state.screen === 'vote', 12000);
    await voteAll(table);
    assert.strictEqual(table.guest.ImposterDance.state.screen, 'reveal');
    assert.strictEqual(table.browser.ImposterDance.state.screen, 'reveal');

    table.host.ImposterDance.state.tracks = [];
    addMp3(table.host);
    table.host.ImposterDance.state.screen = 'library';
    await table.host.ImposterDance.prepareRound();
    await readyAll(table);
    await H.waitFor('runde 2', () => table.host.ImposterDance.state.match.round === 2 && table.host.ImposterDance.state.match.phase === 'dance', 4000);
    assert.strictEqual(table.guest.ImposterDance.state.clipBytes.length, 160012);
    table.room.leave('guest-app');
    table.guestPeer.spec.roleHint = 'guest';
    table.room.rejoin(table.guestPeer);
    await H.wait(40);
    assert.ok(table.host.ImposterDance.state.claims.bea);
  });

  it('nimmt eine registrierte Musikquelle und den Browser-Gast-Pfad', async () => {
    const table = await bootTable();
    await seatAndClaim(table);
    addSourceTrack(table.host);
    await table.host.ImposterDance.prepareRound();
    await readyAll(table);
    await H.waitFor('quelle tanz', () => table.host.ImposterDance.state.match.phase === 'dance', 4000);
    assert.strictEqual(table.browser.ImposterDance.state.clipBytes.length, 160012);
    assert.strictEqual(table.browser.OpenScrBridge.guest, true);
    assert.strictEqual(table.browser.OpenScrBridge.storage, null);
    assert.strictEqual(table.browser.OpenScrBridge.audio, undefined);
    assert.ok(table.historyLog.some((row) => row.title === 'Ton A'));
    await H.waitFor('quelle vote', () => table.host.ImposterDance.state.screen === 'vote', 12000);
  });

  it('nimmt den Clip auch vor dem Spielstand und nach später Namenswahl', async () => {
    const table = await bootTable();
    await seatAndClaim(table);
    addMp3(table.host);
    table.guest.ImposterDance.state.myPid = '';
    await table.host.ImposterDance.prepareRound();
    await H.waitFor('gast clip ohne namen', () => table.guest.ImposterDance.state.incomingClip || table.guest.ImposterDance.state.clipBytes, 4000);
    table.guest.ImposterDance.state.myPid = 'bea';
    table.guest.OpenScrBridge.multiplayer.send({ t: 'seat', pid: 'bea', name: 'Bea', tag: 'BBB' });
    await readyAll(table);
    await H.waitFor('nachzug bereit', () => table.host.ImposterDance.state.match.phase === 'dance', 4000);
  });

  it('öffnet den Raum schon in der Lobby und beendet die Abstimmung wenn ein Gast geht', async () => {
    const room = H.createRoom();
    const hostPeer = H.createPeer(room, { id: 'host-1', name: 'Host', directory: DIRECTORY.slice() });
    const host = H.loadApp(hostPeer, { roster: H.rosterStub() });
    await H.waitFor('raum offen', () => host.ImposterDance.state.role === 'host');
    const guestPeer = H.createPeer(room, { id: 'guest-app', name: 'Bea', directory: DIRECTORY.slice(), autoResume: 'guest' });
    const browserPeer = H.createPeer(room, { id: 'guest-web', name: 'Cem', guest: true, directory: DIRECTORY.slice(), autoResume: 'guest' });
    const guest = H.loadApp(guestPeer, { roster: H.rosterStub() });
    const browser = H.loadApp(browserPeer, { roster: H.rosterStub() });
    const table = { room, host, guest, browser, hostPeer, guestPeer, browserPeer, historyLog: hostPeer.historyLog };
    await H.waitFor('gäste da', () => guest.ImposterDance.state.role === 'guest' && browser.ImposterDance.state.role === 'guest');
    await seatAndClaim(table);
    addMp3(host);
    await host.ImposterDance.prepareRound();
    await readyAll(table);
    await H.waitFor('tanz vor leave', () => host.ImposterDance.state.match.phase === 'dance', 4000);
    await H.waitFor('vote vor leave', () => host.ImposterDance.state.screen === 'vote', 12000);
    host.ImposterDance.state.myPid = 'ada';
    const imposter = host.ImposterDance.state.match.imposterId;
    const suspect = host.ImposterDance.state.match.players.find((player) => player.id !== 'ada' && player.id !== imposter)
      || host.ImposterDance.state.match.players.find((player) => player.id !== 'ada');
    host.document.querySelector('[data-act="suspect"][data-id="' + (imposter === 'ada' ? suspect.id : imposter) + '"]').dispatchEvent(
      new host.MouseEvent('click', { bubbles: true })
    );
    guest.document.querySelector('[data-act="suspect"]').dispatchEvent(new guest.MouseEvent('click', { bubbles: true }));
    room.drop('guest-web');
    await H.waitFor('reveal nach leave', () => host.ImposterDance.state.screen === 'reveal', 2000);
  });

  it('nimmt YouTube-PCM mit 44,1 kHz und zeigt Quellenfehler dem Host', async () => {
    const table = await bootTable();
    await seatAndClaim(table);
    table.host.ImposterDance.registerMusicSource({
      id: 'youtube',
      name: 'YouTube',
      icon: '▶',
      search() { return [{ id: 'dQw4w9wgGcQ', title: 'Clip', seconds: 40 }]; },
      getClip() {
        const rate = 44100;
        const pcm = new Int16Array(rate * 10);
        for (let i = 0; i < pcm.length; i += 1) pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 4800);
        return { pcm: pcm, sampleRate: rate };
      }
    });
    table.host.ImposterDance.state.sourceId = 'youtube';
    table.host.ImposterDance.state.tracks = [{
      id: 'yt1',
      name: 'Clip',
      sourceId: 'youtube',
      item: { id: 'dQw4w9wgGcQ', title: 'Clip', seconds: 40 },
      seconds: 40,
      start: 0,
      random: false
    }];
    table.host.ImposterDance.state.danceSeconds = 10;
    table.host.ImposterDance.state.legacyAudio = true;
    await table.host.ImposterDance.prepareRound();
    await readyAll(table);
    await H.waitFor('youtube tanz', () => table.host.ImposterDance.state.match.phase === 'dance', 4000);
    assert.strictEqual(table.host.ImposterDance.state.clipBytes.length, 160012);
    assert.strictEqual(A.parseClip(table.guest.ImposterDance.state.clipBytes).rate, 16000);
    assert.strictEqual(table.browser.ImposterDance.state.clipBytes.length, 160012);

    table.host.ImposterDance.registerMusicSource({
      id: 'youtube',
      name: 'YouTube',
      search() { return []; },
      getClip() {
        throw new Error('YouTube verlangt gerade eine Bestätigung, dass kein Bot zugreift. Bitte später erneut versuchen.');
      }
    });
    table.host.ImposterDance.state.screen = 'library';
    table.host.ImposterDance.state.match.phase = 'reveal';
    await table.host.ImposterDance.prepareRound();
    assert.match(table.host.ImposterDance.state.error, /Bestätigung, dass kein Bot zugreift/);
    assert.strictEqual(table.host.ImposterDance.state.busy, false);
    assert.strictEqual(table.host.ImposterDance.state.playBusy, false);
    assert.strictEqual(table.host.ImposterDance.state.screen, 'library');
    assert.match(table.host.document.getElementById('app').innerHTML, /Bestätigung, dass kein Bot zugreift/);
  });

  it('fällt ohne sendBinary auf JSON-Stücke zurück und übersteht einen Cut-Fehler', async () => {
    const table = await bootTable({ binary: false, cutFails: true });
    await seatAndClaim(table);
    addMp3(table.host);
    await table.host.ImposterDance.prepareRound();
    await readyAll(table);
    await H.waitFor('fallback tanz', () => table.host.ImposterDance.state.match.phase === 'dance', 6000);
    assert.strictEqual(table.guest.ImposterDance.state.clipBytes.length, 160012);
    assert.strictEqual(table.browser.ImposterDance.state.clipBytes.length, 160012);
  });
});
