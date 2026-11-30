/*
 * Movie ⟷ Voice sound mix. One slider sets the balance between the movie and
 * your partner's voice; auto-balance lowers the movie while your partner talks.
 *
 * Movie levels never exceed 100%, so they are applied as plain player volume
 * (media elements, or YouTube/Vimeo player messages). Voice above 100% needs
 * Web Audio, because media elements stop at 100%: the voice element is muted
 * and the same stream plays through a gain and a limiter instead. Web Audio is
 * only used for that boost and for hearing when your partner talks; until the
 * browser allows audio (a click on the page), voice plays at up to 100%.
 */

export const MIX_DEFAULT = 50;
export const MOVIE_FLOOR = 0.15;
export const VOICE_FLOOR = 0.15;
export const VOICE_BOOST = 3;
export const DUCKED = 0.35;
export const SPEECH_LEVEL = 0.02;
export const SPEECH_HOLD_MS = 700;
const TICK_MS = 50;

export function cleanMix(value) {
  if (value === null || value === undefined || value === '') return MIX_DEFAULT;
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : MIX_DEFAULT;
}

/** 0 = all movie, 50 = even, 100 = all voice. Voice is boosted past 100% on the voice side. */
export function mixLevels(value) {
  const mix = cleanMix(value);
  const towardVoice = Math.max(0, mix - 50) / 50;
  const towardMovie = Math.max(0, 50 - mix) / 50;
  const round = (number) => Math.round(number * 1000) / 1000;
  return {
    movie: round(1 - towardVoice * (1 - MOVIE_FLOOR)),
    voice: round((1 - towardMovie * (1 - VOICE_FLOOR)) * (1 + towardVoice * (VOICE_BOOST - 1))),
  };
}

export function mixText(value) {
  const { movie, voice } = mixLevels(value);
  return `Movie ${Math.round(movie * 100)}%, voice ${Math.round(voice * 100)}%`;
}

/** Follow speech: dip quickly when your partner starts talking, recover gently. */
export function nextDuck(current, talking, { attack = 0.45, release = 0.1 } = {}) {
  const target = talking ? DUCKED : 1;
  const next = current + (target - current) * (target < current ? attack : release);
  return Math.abs(next - target) < 0.01 ? target : next;
}

export function rms(samples) {
  if (!samples?.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

function audioTrack(stream) {
  return stream?.getAudioTracks?.().find((track) => track.readyState === 'live') ?? null;
}

export class SoundMix {
  /**
   * voiceElement: the media element attached to your partner's camera stream.
   * movieOutputs(): the current movie players, each a function taking a 0–1 volume.
   */
  constructor({ voiceElement, movieOutputs = () => [], AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext,
    now = () => performance.now(), every = (callback, ms) => setInterval(callback, ms), stop = (timer) => clearInterval(timer) } = {}) {
    this.voiceElement = voiceElement;
    this.movieOutputs = movieOutputs;
    this._AudioContext = AudioContextClass;
    this._now = now;
    this._every = every;
    this._stop = stop;
    this.mix = MIX_DEFAULT;
    this.autoBalance = true;
    this.duck = 1;
    this.talking = false;
    this.context = null;
    this._stream = null;
    this._track = null;
    this._source = null;
    this._lastSpeech = -Infinity;
    this._lastMovie = null;
    this._timer = null;
    this._samples = null;
  }

  get levels() { return mixLevels(this.mix); }
  get running() { return this.context?.state === 'running'; }
  /** True while voice above 100% plays through Web Audio instead of the element. */
  get boosting() { return this.levels.voice > 1 && this.running && !!this._source; }

  setMix(value) { this.mix = cleanMix(value); this.apply(); return this.mix; }

  setAutoBalance(enabled) {
    this.autoBalance = !!enabled;
    if (!this.autoBalance) { this.talking = false; this.duck = 1; }
    this.apply();
    return this.autoBalance;
  }

  /** Call from a click or key press so the browser lets audio start. */
  resume() {
    if (!this._AudioContext) return Promise.resolve(false);
    try {
      if (!this.context || this.context.state === 'closed') {
        this.context = new this._AudioContext({ latencyHint: 'interactive' });
        this._boost = this.context.createGain();
        this._boost.gain.value = 0;
        // A limiter keeps a boosted voice from clipping on loud moments.
        this._limiter = this.context.createDynamicsCompressor();
        this._limiter.threshold.value = -6;
        this._limiter.knee.value = 3;
        this._limiter.ratio.value = 20;
        this._limiter.attack.value = 0.003;
        this._limiter.release.value = 0.15;
        this._analyser = this.context.createAnalyser();
        this._analyser.fftSize = 1024;
        this._boost.connect(this._limiter).connect(this.context.destination);
        this._connect();
      }
      const context = this.context;
      const started = context.state === 'running' ? Promise.resolve() : context.resume();
      return Promise.resolve(started).then(() => { this.apply(); return context.state === 'running'; }, () => false);
    } catch {
      return Promise.resolve(false);
    }
  }

  /** Your partner's camera stream. Call again when its tracks change. */
  setVoiceStream(stream) {
    const track = audioTrack(stream);
    if (stream === this._stream && track === this._track) { this.apply(); return; }
    this._stream = stream;
    this._track = track;
    this._connect();
    this.apply();
  }

  _connect() {
    try { this._source?.disconnect(); } catch { /* Already disconnected. */ }
    this._source = null;
    if (!this.context || !this._track) return;
    try {
      // Bind to the one live voice track, not shared-tab audio or a stale track.
      this._source = this.context.createMediaStreamSource(new MediaStream([this._track]));
      this._source.connect(this._analyser);
      this._source.connect(this._boost);
    } catch { this._source = null; }
  }

  /** Re-apply the mix, for example after a player or stream changes. */
  apply({ force = false } = {}) {
    const { movie, voice } = this.levels;
    const boosting = this.boosting;
    if (this.voiceElement) {
      if (boosting) this.voiceElement.muted = true;
      else {
        this.voiceElement.muted = false;
        this.voiceElement.volume = Math.min(1, voice);
      }
    }
    if (this._boost) this._boost.gain.setTargetAtTime(boosting ? voice : 0, this.context.currentTime, 0.03);
    this._setMovie(movie * this.duck, force);
    this._schedule();
  }

  _setMovie(volume, force) {
    const value = Math.min(1, Math.max(0, Math.round(volume * 1000) / 1000));
    if (!force && this._lastMovie !== null && Math.abs(value - this._lastMovie) < 0.004) return;
    this._lastMovie = value;
    for (const output of this.movieOutputs() || []) {
      try { output(value); } catch { /* A player that is not ready yet gets the next update. */ }
    }
  }

  _schedule() {
    const listening = this.autoBalance && this.running && !!this._source;
    if (listening && !this._timer) this._timer = this._every(() => this._tick(), TICK_MS);
    else if (!listening && this._timer) {
      this._stop(this._timer);
      this._timer = null;
      this.talking = false;
      if (this.duck !== 1) { this.duck = 1; this._setMovie(this.levels.movie, false); }
    }
  }

  _tick() {
    if (!this._analyser || !this._source) return;
    if (!this._samples) this._samples = new Float32Array(this._analyser.fftSize);
    this._analyser.getFloatTimeDomainData(this._samples);
    this.hear(rms(this._samples));
  }

  /** One level reading of your partner's voice (0–1 RMS). */
  hear(level) {
    const time = this._now();
    if (level >= SPEECH_LEVEL) this._lastSpeech = time;
    this.talking = this.autoBalance && time - this._lastSpeech < SPEECH_HOLD_MS;
    const duck = nextDuck(this.duck, this.talking);
    // Tiny steps are skipped while moving, so the last step always lands exactly.
    if (duck !== this.duck) { this.duck = duck; this._setMovie(this.levels.movie * duck, duck === DUCKED || duck === 1); }
  }

  close() {
    if (this._timer) this._stop(this._timer);
    this._timer = null;
    try { this._source?.disconnect(); } catch { /* Already disconnected. */ }
    this._source = null;
    void this.context?.close?.().catch?.(() => {});
    this.context = null;
  }
}
