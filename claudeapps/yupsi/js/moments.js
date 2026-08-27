/**
 * MomentPlayer
 *
 * A mindfulness moment, picked at random from three kinds:
 *   audio    - breath sounds to follow along with
 *   figure   - an animated person taking mindful breaths
 *   words    - the reminder, on its own
 *
 * All three run off one clock (`BREATH` below) so the guidance text, the
 * figure and the sound stay in step.
 */

// One full guided breath, in seconds.
const BREATH = { in: 4, hold: 1, out: 6, rest: 1 };
const CYCLE = BREATH.in + BREATH.hold + BREATH.out + BREATH.rest;
const CYCLES = 2;
const WORDS_DURATION = 11;

const REMINDER = 'why waste your breath on a sigh when you can take a mindful breath?';

// Point this at a recorded breath clip (e.g. 'assets/breath.mp3') to play it
// instead of the synthesised breaths. Empty means synthesise, and keeps the
// app from requesting a file that is not there.
const BREATH_CLIP = '';

const KINDS = ['audio', 'figure', 'words'];

export class MomentPlayer {
  /**
   * @param {HTMLElement} root  the moment overlay
   */
  constructor(root) {
    this.root = root;
    this.panels = {
      audio: root.querySelector('[data-panel="audio"]'),
      figure: root.querySelector('[data-panel="figure"]'),
      words: root.querySelector('[data-panel="words"]'),
    };
    this.cue = root.querySelector('[data-cue]');
    this.countdown = root.querySelector('[data-countdown]');
    this.orb = root.querySelector('[data-orb]');
    this.figureBody = root.querySelector('[data-figure-body]');
    this.figureHead = root.querySelector('[data-figure-head]');
    this.figureRing = root.querySelector('[data-figure-ring]');
    this.wordsEl = root.querySelector('[data-words]');
    this.wordsEl.textContent = REMINDER;

    this.ctx = null;
    this.noiseBuffer = null;
    this.recording = null;
    this.recordingChecked = false;
    this.lastKind = null;
    this.active = null;
  }

  /**
   * Must be called from a user gesture (the Start button) so audio is allowed
   * to play later, when a sigh interrupts.
   */
  async prime() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = makeNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this._loadRecording();
  }

  /** Pick a kind that is not the one we just played. */
  pickKind() {
    const options = KINDS.filter((k) => k !== this.lastKind);
    return options[Math.floor(Math.random() * options.length)];
  }

  /**
   * Show a moment. Resolves when it finishes on its own or is dismissed.
   * @returns {Promise<string>} the kind that was played
   */
  play(kind = this.pickKind()) {
    this.stop();
    this.lastKind = kind;

    const duration = kind === 'words' ? WORDS_DURATION : CYCLE * CYCLES;
    const root = this.root;

    for (const [name, panel] of Object.entries(this.panels)) {
      panel.hidden = name !== kind;
    }
    root.dataset.kind = kind;
    root.hidden = false;
    // Let the browser paint the hidden state before the fade-in starts.
    requestAnimationFrame(() => root.classList.add('is-open'));

    if (kind === 'audio') this._playBreathSound();

    return new Promise((resolve) => {
      const startedAt = performance.now();
      let raf = 0;

      const finish = () => {
        cancelAnimationFrame(raf);
        this.active = null;
        this._stopSound();
        root.classList.remove('is-open');
        setTimeout(() => {
          if (!this.active) root.hidden = true;
        }, 420);
        resolve(kind);
      };

      const frame = (now) => {
        const elapsed = (now - startedAt) / 1000;
        if (elapsed >= duration) return finish();
        this._render(kind, elapsed, duration);
        raf = requestAnimationFrame(frame);
      };

      this._render(kind, 0, duration);
      raf = requestAnimationFrame(frame);
      this.active = { finish };
    });
  }

  /** Dismiss whatever is playing. */
  stop() {
    if (this.active) this.active.finish();
    this._stopSound();
  }

  get isPlaying() {
    return this.active !== null;
  }

  _render(kind, elapsed, duration) {
    const remaining = Math.max(0, Math.ceil(duration - elapsed));
    if (this.countdown) this.countdown.textContent = `${remaining}s`;

    if (kind === 'words') {
      this.cue.textContent = 'a moment for you';
      return;
    }

    const { value, label } = breathAt(elapsed);
    this.cue.textContent = label;

    if (kind === 'audio' && this.orb) {
      const scale = 0.62 + value * 0.38;
      this.orb.style.transform = `scale(${scale.toFixed(3)})`;
      this.orb.style.opacity = (0.55 + value * 0.45).toFixed(3);
    }

    if (kind === 'figure') {
      // Chest expands, shoulders and head lift a little with the in-breath.
      const chest = 1 + value * 0.085;
      this.figureBody.setAttribute(
        'transform',
        `translate(110 230) scale(${chest.toFixed(4)} ${(1 + value * 0.05).toFixed(4)}) translate(-110 -230)`
      );
      this.figureHead.setAttribute('transform', `translate(0 ${(-value * 5).toFixed(2)})`);
      this.figureRing.setAttribute('r', (78 + value * 26).toFixed(2));
      this.figureRing.setAttribute('opacity', (0.16 + value * 0.34).toFixed(3));
    }
  }

  // --- sound -------------------------------------------------------------

  /**
   * If a recorded breath clip has been dropped into assets/, use it.
   * Otherwise the breaths are synthesised, so the app ships with no binaries
   * and still has something to listen to.
   */
  _loadRecording() {
    if (this.recordingChecked || !BREATH_CLIP) return;
    this.recordingChecked = true;
    const audio = new Audio(BREATH_CLIP);
    audio.preload = 'auto';
    audio.addEventListener('canplaythrough', () => { this.recording = audio; }, { once: true });
    audio.addEventListener('error', () => { this.recording = null; }, { once: true });
    audio.load();
  }

  _playBreathSound() {
    if (this.recording) {
      this.recording.currentTime = 0;
      const played = this.recording.play();
      if (played && played.catch) played.catch(() => this._synthesiseBreaths());
      return;
    }
    this._synthesiseBreaths();
  }

  _synthesiseBreaths() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t0 = this.ctx.currentTime + 0.05;
    this.voices = [];
    for (let i = 0; i < CYCLES; i++) {
      const base = t0 + i * CYCLE;
      // Inhale: quieter, rising through the nose.
      this.voices.push(this._breath(base, BREATH.in, 420, 1150, 0.24, 0.62));
      // Exhale: fuller, falling away.
      this.voices.push(this._breath(base + BREATH.in + BREATH.hold, BREATH.out, 980, 380, 0.36, 0.22));
    }
  }

  /**
   * One breath: band-passed noise whose centre frequency sweeps and whose
   * loudness rises to a peak and then falls away.
   * @param {number} at       context time to start
   * @param {number} dur      seconds
   * @param {number} fStart   filter centre at the start, Hz
   * @param {number} fEnd     filter centre at the end, Hz
   * @param {number} peak     peak gain
   * @param {number} peakAt   where the peak sits, 0..1 through the breath
   */
  _breath(at, dur, fStart, fEnd, peak, peakAt) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 0.9;
    band.frequency.setValueAtTime(fStart, at);
    band.frequency.exponentialRampToValueAtTime(Math.max(60, fEnd), at + dur);

    const tame = ctx.createBiquadFilter();
    tame.type = 'lowpass';
    tame.frequency.value = 3400;

    const gain = ctx.createGain();
    const peakTime = at + dur * peakAt;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, peakTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);

    src.connect(band).connect(tame).connect(gain).connect(this.master);
    src.start(at);
    src.stop(at + dur + 0.05);
    return src;
  }

  _stopSound() {
    if (this.recording) {
      this.recording.pause();
      this.recording.currentTime = 0;
    }
    if (this.voices) {
      for (const v of this.voices) {
        try { v.stop(); } catch (_) { /* already stopped */ }
      }
      this.voices = null;
    }
  }
}

/** Where we are in the guided breath at `elapsed` seconds. */
function breathAt(elapsed) {
  const t = elapsed % CYCLE;
  if (t < BREATH.in) {
    return { value: easeInOut(t / BREATH.in), label: 'breathe in' };
  }
  if (t < BREATH.in + BREATH.hold) {
    return { value: 1, label: 'hold' };
  }
  if (t < BREATH.in + BREATH.hold + BREATH.out) {
    const p = (t - BREATH.in - BREATH.hold) / BREATH.out;
    return { value: 1 - easeInOut(p), label: 'breathe out' };
  }
  return { value: 0, label: 'rest' };
}

function easeInOut(p) {
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
}

function makeNoiseBuffer(ctx) {
  const length = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Gently low-passed noise is closer to breath than raw white noise.
    last = last * 0.72 + white * 0.28;
    data[i] = last * 1.6;
  }
  return buffer;
}
