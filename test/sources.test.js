const assert = require('assert');
const S = require('../sources.js');
const A = require('../audio.js');

function toneSource(id) {
  return {
    id: id,
    name: 'Testton',
    icon: '♪',
    search: function (query) {
      const title = query ? 'Treffer ' + query : 'Ton A';
      return [{ id: 'tone-a', title: title, seconds: 10 }];
    },
    getClip: function (item, startSec, durationSec) {
      const rate = A.RATE;
      const count = Math.round(durationSec * rate);
      const pcm = new Int16Array(count);
      for (let i = 0; i < count; i += 1) pcm[i] = Math.round(Math.sin((i + startSec * rate) / 20) * 4000);
      return { pcm: pcm, sampleRate: rate, item: item.id };
    }
  };
}

const missing = S.registerMusicSource({ id: 'x' });
assert.strictEqual(missing.ok, false);

const registered = S.registerMusicSource(toneSource('ton'));
assert.strictEqual(registered.ok, true);
assert.strictEqual(registered.source.icon, '♪');
assert.deepStrictEqual(S.list().filter((item) => item.id === 'ton').map((item) => item.name), ['Testton']);

const again = S.registerMusicSource(Object.assign(toneSource('ton'), { name: 'Testton neu' }));
assert.strictEqual(again.ok, true);
assert.strictEqual(S.list().filter((item) => item.id === 'ton').length, 1);
assert.strictEqual(S.get('ton').name, 'Testton neu');

async function main() {
const found = await S.get('ton').search('hallo');
assert.strictEqual(found[0].title, 'Treffer hallo');
const produced = await S.get('ton').getClip(found[0], 1, 10);
const packet = S.toClipBytes(produced, A);
assert.strictEqual(packet.length, A.CLIP_BYTES);
assert.ok(A.rms(A.parseClip(packet).samples) > 50);
assert.strictEqual(S.toClipBytes(packet, A), packet);
assert.throws(() => S.toClipBytes(packet.subarray(0, 100), A), /Länge|Ton/);
const shortPacket = A.clipFromPcm(new Int16Array(A.RATE), A.RATE, 0, 10, A.LEGACY_RATE);
assert.throws(() => S.toClipBytes(shortPacket, A, 10, A.RATE), /Länge/);

const floats = new Float32Array(A.RATE);
for (let i = 0; i < floats.length; i += 1) floats[i] = Math.sin(i / 30) * 0.2;
const buffer = {
  numberOfChannels: 1,
  sampleRate: A.RATE,
  duration: 1,
  getChannelData: function () { return floats; }
};
assert.strictEqual(S.toClipBytes(buffer, A).length, A.CLIP_BYTES);

const raw = new ArrayBuffer(2000);
const view = new DataView(raw);
for (let i = 0; i < 1000; i += 1) view.setInt16(i * 2, 1000, true);
assert.strictEqual(S.toClipBytes(raw, A).length, A.CLIP_BYTES);

function youtubePcm(rate, seconds) {
  const count = Math.round(rate * seconds);
  const pcm = new Int16Array(count);
  for (let i = 0; i < count; i += 1) pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 5000);
  return { pcm: pcm, sampleRate: rate };
}
const from441 = S.toClipBytes(youtubePcm(44100, 10), A, 10, A.LEGACY_RATE);
assert.strictEqual(from441.length, A.clipBytesFor(10, A.LEGACY_RATE));
assert.strictEqual(A.parseClip(from441).rate, 16000);
assert.ok(A.rms(A.parseClip(from441).samples) > 50);
const from24 = S.toClipBytes(youtubePcm(24000, 10), A, 10, A.LEGACY_RATE);
assert.strictEqual(from24.length, 160012);
assert.strictEqual(A.parseClip(from24).rate, 16000);
const ytFloats = new Float32Array(44100 * 10);
for (let i = 0; i < ytFloats.length; i += 1) ytFloats[i] = Math.sin((2 * Math.PI * 330 * i) / 44100) * 0.25;
const fromFloat = S.toClipBytes({ pcm: ytFloats, sampleRate: 44100 }, A, 10, A.LEGACY_RATE);
assert.strictEqual(fromFloat.length, 160012);
assert.ok(A.rms(A.parseClip(fromFloat).samples) > 50);

assert.strictEqual(S.versionAtLeast('1.0.0', '1.0.0'), true);
assert.strictEqual(S.versionAtLeast('1.2.0', '1.0.0'), true);
assert.strictEqual(S.versionAtLeast('1.0.0', '1.1.0'), false);

const wrong = S.ingestAddon({
  manifest: { id: 'fremd', targetScrapp: 'other', minScrappVersion: '1.0.0' },
  register: function () { throw new Error('darf nicht laufen'); }
});
assert.strictEqual(wrong.ok, false);
const repoTarget = S.ingestAddon({
  manifest: {
    id: 'repo-ton',
    version: '0.1.0',
    targetScrapp: 'Krust3nKaese3/ImposterDanceScrapp',
    minScrappVersion: '1.0.0',
    entry: 'addon.js'
  },
  register: function (api) { api.registerMusicSource(toneSource('repo-ton')); }
});
assert.strictEqual(repoTarget.ok, true);
assert.ok(S.get('repo-ton'));

const old = S.ingestAddon({
  manifest: {
    id: 'zu-neu',
    version: '1.0.0',
    targetScrapp: 'imposter-dance',
    minScrappVersion: '9.0.0'
  },
  register: function (api) { api.registerMusicSource(toneSource('zu-neu')); }
});
assert.strictEqual(old.ok, false);
assert.strictEqual(S.get('zu-neu'), null);

let seenApi = null;
const added = S.ingestAddon({
  manifest: {
    id: 'demo-ton',
    name: 'Testton',
    version: '0.1.0',
    icon: '♪',
    targetScrapp: 'Imposter Dance',
    minScrappVersion: '1.0.0',
    entry: 'addon.js'
  },
  register: function (api) {
    seenApi = api;
    api.registerMusicSource(toneSource('demo-ton'));
  }
});
assert.strictEqual(added.ok, true);
assert.strictEqual(seenApi.scrappId, 'imposter-dance');
assert.strictEqual(seenApi.version, '1.0.0');
assert.ok(S.get('demo-ton'));
const duplicate = S.ingestAddon({
  manifest: { id: 'demo-ton', version: '0.1.0', targetScrapp: 'imposter-dance' },
  register: function () { throw new Error('doppelt'); }
});
assert.strictEqual(duplicate.duplicate, true);

const slot = {};
S.installAddonSlot(slot);
slot['openscr:addon'] = {
  manifest: { id: 'slot-ton', version: '0.1.0', targetScrapp: 'imposter-dance', minScrappVersion: '1.0.0', entry: 'addon.js' },
  register: function (api) { api.registerMusicSource(toneSource('slot-ton')); }
};
assert.ok(S.get('slot-ton'));

assert.strictEqual(globalThis.ImposterDance.registerMusicSource, S.registerMusicSource);
console.log('ok sources');
}

main();
