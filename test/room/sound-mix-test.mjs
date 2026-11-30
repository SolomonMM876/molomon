import assert from 'node:assert/strict';
import test from 'node:test';
import { SoundMix, mixLevels, mixText, cleanMix, nextDuck, rms, DUCKED, MOVIE_FLOOR, VOICE_FLOOR, VOICE_BOOST, SPEECH_HOLD_MS } from '../../room/sound-mix.js';

// Minimal stand-ins for Web Audio and media streams.
class Param { constructor(value) { this.value = value; } setTargetAtTime(value) { this.value = value; } }
class Node { constructor() { this.outputs = []; this.disconnected = false; } connect(node) { this.outputs.push(node); return node; } disconnect() { this.disconnected = true; } }
class Context {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = new Node(); this.sources = []; Context.last = this; }
  createGain() { return Object.assign(new Node(), { gain: new Param(1) }); }
  createDynamicsCompressor() { const node = new Node(); for (const key of ['threshold', 'knee', 'ratio', 'attack', 'release']) node[key] = new Param(0); return node; }
  createAnalyser() { const node = Object.assign(new Node(), { fftSize: 2048, level: 0 }); node.getFloatTimeDomainData = (samples) => samples.fill(node.level); return node; }
  createMediaStreamSource(stream) { const node = Object.assign(new Node(), { stream }); this.sources.push(node); return node; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
}
globalThis.MediaStream = class { constructor(tracks) { this.tracks = tracks; } };
const track = (kind = 'audio', readyState = 'live') => ({ kind, readyState });
const stream = (...tracks) => ({ getAudioTracks: () => tracks.filter((item) => item.kind === 'audio') });

function setup({ audio = true } = {}) {
  const voiceElement = { muted: false, volume: 1, dataset: {} };
  const movie = [];
  const timers = [];
  let time = 0;
  const mix = new SoundMix({
    voiceElement,
    movieOutputs: () => [(volume) => movie.push(volume)],
    AudioContextClass: audio ? Context : undefined,
    now: () => time,
    every: (callback) => { timers.push(callback); return timers.length; },
    stop: (id) => { timers[id - 1] = null; },
  });
  return { mix, voiceElement, movie, timers, advance(ms) { time += ms; }, tick() { timers.filter(Boolean).forEach((callback) => callback()); } };
}

test('the slider moves from all movie to all voice, boosting voice on the voice side', () => {
  assert.deepEqual(mixLevels(50), { movie: 1, voice: 1 }, 'the middle is even');
  assert.deepEqual(mixLevels(0), { movie: 1, voice: VOICE_FLOOR });
  assert.deepEqual(mixLevels(100), { movie: MOVIE_FLOOR, voice: VOICE_BOOST });
  assert.ok(mixLevels(75).movie < 1 && mixLevels(75).voice > 1);
  let previous = mixLevels(0);
  for (let value = 1; value <= 100; value++) {
    const levels = mixLevels(value);
    assert.ok(levels.movie <= previous.movie && levels.voice >= previous.voice, `the ratio only moves toward voice at ${value}`);
    assert.ok(levels.movie > 0 && levels.voice > 0, 'neither side is fully silenced');
    previous = levels;
  }
  for (const bad of [undefined, null, '', 'loud', NaN, Infinity]) assert.equal(cleanMix(bad), 50);
  assert.equal(cleanMix(-20), 0);
  assert.equal(cleanMix(140), 100);
  assert.equal(mixText(100), 'Movie 15%, voice 300%');
});

test('auto-balance dips quickly and recovers gently', () => {
  assert.equal(rms([]), 0);
  assert.equal(rms([0.5, -0.5]), 0.5);
  let duck = 1;
  duck = nextDuck(duck, true);
  assert.ok(duck < 0.75, 'the first reading already lowers the movie a lot');
  for (let index = 0; index < 20; index++) duck = nextDuck(duck, true);
  assert.equal(duck, DUCKED);
  const afterOne = nextDuck(duck, false);
  assert.ok(afterOne > DUCKED && afterOne - DUCKED < 0.1, 'recovery is gradual');
  for (let index = 0; index < 200; index++) duck = nextDuck(duck, false);
  assert.equal(duck, 1);
});

test('before the browser allows Web Audio, voice stays on the element at up to 100%', () => {
  const { mix, voiceElement, movie } = setup();
  mix.setVoiceStream(stream(track()));
  mix.setMix(100);
  assert.equal(voiceElement.muted, false);
  assert.equal(voiceElement.volume, 1, 'element volume never exceeds 100%');
  assert.equal(movie.at(-1), MOVIE_FLOOR);
  mix.setMix(0);
  assert.equal(voiceElement.volume, VOICE_FLOOR);
  assert.equal(movie.at(-1), 1);
  const plain = setup({ audio: false });
  plain.mix.setMix(100);
  return plain.mix.resume().then((running) => { assert.equal(running, false); assert.equal(plain.voiceElement.muted, false); });
});

test('voice above 100% plays through a limited Web Audio boost instead of the element', async () => {
  const { mix, voiceElement } = setup();
  mix.setVoiceStream(stream(track('audio', 'ended'), track()));
  assert.equal(await mix.resume(), true);
  const context = Context.last;
  assert.equal(context.sources.length, 1);
  assert.equal(context.sources[0].stream.tracks[0].readyState, 'live', 'only the live voice track is used');
  mix.setMix(100);
  assert.equal(mix.boosting, true);
  assert.equal(voiceElement.muted, true, 'the element is muted so the voice is not heard twice');
  assert.equal(mix._boost.gain.value, VOICE_BOOST);
  assert.ok(mix._limiter.ratio.value >= 12, 'a limiter follows the boost');
  mix.setMix(50);
  assert.equal(mix.boosting, false);
  assert.equal(voiceElement.muted, false);
  assert.equal(voiceElement.volume, 1);
  assert.equal(mix._boost.gain.value, 0);
  mix.setVoiceStream(stream());
  mix.setMix(100);
  assert.equal(mix.boosting, false, 'no boost without a voice track');
  assert.equal(voiceElement.muted, false);
  mix.close();
  assert.equal(context.state, 'closed');
});

test('auto-balance lowers the movie while your partner talks, then brings it back', async () => {
  const f = setup();
  f.mix.setVoiceStream(stream(track()));
  await f.mix.resume();
  assert.equal(f.timers.filter(Boolean).length, 1, 'listening starts once audio runs');
  const analyser = f.mix._analyser;
  analyser.level = 0.1;
  for (let index = 0; index < 12; index++) { f.advance(50); f.tick(); }
  assert.equal(f.mix.talking, true);
  assert.equal(f.movie.at(-1), DUCKED);
  analyser.level = 0.001;
  f.advance(SPEECH_HOLD_MS - 100); f.tick();
  assert.equal(f.movie.at(-1), DUCKED, 'short pauses between words keep the movie down');
  for (let index = 0; index < 120; index++) { f.advance(50); f.tick(); }
  assert.equal(f.mix.talking, false);
  assert.equal(f.movie.at(-1), 1);
  f.mix.setMix(100);
  analyser.level = 0.1;
  for (let index = 0; index < 12; index++) { f.advance(50); f.tick(); }
  assert.equal(f.movie.at(-1), Math.round(MOVIE_FLOOR * DUCKED * 1000) / 1000, 'ducking applies on top of the mix');
  f.mix.setAutoBalance(false);
  assert.equal(f.timers.filter(Boolean).length, 0, 'listening stops');
  assert.equal(f.movie.at(-1), MOVIE_FLOOR, 'the movie returns to the mix level');
});

test('movie updates skip tiny changes unless forced, and a failing player does not stop others', () => {
  const calls = [];
  const mix = new SoundMix({ movieOutputs: () => [() => { throw new Error('not ready'); }, (volume) => calls.push(volume)], AudioContextClass: undefined });
  mix.apply();
  mix.apply();
  assert.deepEqual(calls, [1]);
  mix.apply({ force: true });
  assert.deepEqual(calls, [1, 1]);
  mix.setMix(51);
  assert.equal(calls.length, 3);
});
