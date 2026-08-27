/**
 * SighDetector
 *
 * Listens to the microphone and reports when it hears something that looks
 * like a sigh: a long, breathy, unpitched exhale that swells and then fades.
 *
 * A frame of audio is reduced to four features:
 *   level      - loudness in dB, compared against an adaptive noise floor
 *   flatness   - spectral flatness. Breath is noise-like (high); a voice,
 *                music or a hum is harmonic (low), so this is what keeps
 *                talking from tripping the detector.
 *   centroid   - the "brightness" of the frame in Hz. Breath sits mid/high;
 *                thumps and rumble sit very low.
 *   lowRatio   - share of energy below 250 Hz. Handling noise and door slams
 *                are almost all low end, breath is not.
 *
 * Frames above the floor are gathered into a candidate event. When the event
 * ends it is scored: hard gates on duration and loudness, then a weighted
 * score over the remaining features. Sensitivity moves both the onset
 * threshold and the score a candidate has to beat.
 */

const FFT_SIZE = 2048;
const FRAME_MS = 40;

// Only these frequencies are used for flatness / centroid. Below 250 Hz is
// mostly room rumble; above 8 kHz there is little breath energy left.
const BAND_LO_HZ = 250;
const BAND_HI_HZ = 8000;
const LOW_BAND_HZ = 250;

// getFloatFrequencyData is not clamped by the analyser's minDecibels, so true
// digital silence (a muted or stalled input) reports absurd values like
// -200 dB. Left alone that drags the noise floor somewhere no real sound can
// reach, and every frame afterwards looks like an onset. Clamping the frame
// keeps the floor inside the range a microphone can actually produce.
const MIN_DB = -100;

const MIN_DURATION_MS = 550;
const MAX_DURATION_MS = 3200;
// A candidate longer than this is continuous sound (speech, traffic, a fan),
// not a single breath, so it is thrown away rather than scored.
const ABORT_DURATION_MS = 4500;

export const SENSITIVITY = {
  low:    { onsetDb: 13, scoreToBeat: 0.72, flatnessFloor: 0.26 },
  medium: { onsetDb: 10, scoreToBeat: 0.62, flatnessFloor: 0.22 },
  high:   { onsetDb: 7.5, scoreToBeat: 0.52, flatnessFloor: 0.18 },
};

export class SighDetector {
  /**
   * @param {object} options
   * @param {(info: object) => void} options.onSigh    called when a sigh is accepted
   * @param {(level: number) => void} [options.onLevel] 0..1 loudness, every frame
   * @param {(result: object) => void} [options.onEvaluate] every scored candidate
   * @param {string} [options.sensitivity]              key of SENSITIVITY
   * @param {number} [options.cooldownMs]               quiet period after a detection
   */
  constructor({ onSigh, onLevel, onEvaluate, sensitivity = 'medium', cooldownMs = 6000 } = {}) {
    this.onSigh = onSigh || (() => {});
    this.onLevel = onLevel || (() => {});
    this.onEvaluate = onEvaluate || (() => {});
    this.cooldownMs = cooldownMs;
    this.setSensitivity(sensitivity);

    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.timer = null;

    this.paused = false;
    this.suspendedUntil = 0;

    this.floorDb = -70;
    this.candidate = null;
    this.lastLevel = 0;
  }

  setSensitivity(key) {
    this.sensitivityKey = SENSITIVITY[key] ? key : 'medium';
    this.tuning = SENSITIVITY[this.sensitivityKey];
  }

  get isRunning() {
    return this.timer !== null;
  }

  async start() {
    if (this.isRunning) return;

    // The browser's own cleanup is the enemy here: noise suppression treats a
    // breath as noise and removes it, and AGC hides the swell-and-fade shape.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = FFT_SIZE;
    this.analyser.smoothingTimeConstant = 0; // smoothing is done per feature
    this.analyser.minDecibels = -100;
    this.analyser.maxDecibels = -10;

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);

    this.freq = new Float32Array(this.analyser.frequencyBinCount);

    this.binHz = this.ctx.sampleRate / this.analyser.fftSize;
    this.loBin = Math.max(1, Math.round(BAND_LO_HZ / this.binHz));
    this.hiBin = Math.min(this.freq.length - 1, Math.round(BAND_HI_HZ / this.binHz));
    this.lowBandBin = Math.max(1, Math.round(LOW_BAND_HZ / this.binHz));

    this.floorDb = -70;
    this.candidate = null;
    this.timer = setInterval(() => this._tick(), FRAME_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.candidate = null;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.ctx && this.ctx.state !== 'closed') this.ctx.close();
    this.ctx = null;
    this.analyser = null;
    this.lastLevel = 0;
  }

  /** Stop scoring, but keep the mic open (used while a moment is playing). */
  pause() {
    this.paused = true;
    this.candidate = null;
  }

  resume() {
    this.paused = false;
    this.candidate = null;
    this.suspendedUntil = performance.now() + 1200; // let the room settle
  }

  _tick() {
    if (!this.analyser) return;

    const f = this._features();
    const now = performance.now();

    // Adaptive noise floor: drop to a new quiet level quickly, creep up to a
    // louder one slowly, so a long sigh cannot raise the floor out from under
    // itself.
    const rate = f.db < this.floorDb ? 0.25 : 0.0025;
    this.floorDb += (f.db - this.floorDb) * rate;

    // Level for the visuals: how far above the floor we are, over ~35 dB.
    const above = f.db - this.floorDb;
    const target = Math.max(0, Math.min(1, above / 35));
    this.lastLevel += (target - this.lastLevel) * 0.3;
    this.onLevel(this.lastLevel);

    if (this.paused || now < this.suspendedUntil) {
      this.candidate = null;
      return;
    }

    const onsetDb = this.floorDb + this.tuning.onsetDb;
    const releaseDb = this.floorDb + this.tuning.onsetDb * 0.5;

    if (!this.candidate) {
      if (f.db > onsetDb && f.flatness > this.tuning.flatnessFloor * 0.6) {
        this.candidate = { startedAt: now, frames: [f], floorDb: this.floorDb };
      }
      return;
    }

    this.candidate.frames.push(f);
    const duration = now - this.candidate.startedAt;

    if (duration > ABORT_DURATION_MS) {
      // Continuous sound. Wait a beat before opening another candidate, so a
      // long noise cannot be re-entered frame after frame.
      this.candidate = null;
      this.suspendedUntil = now + 500;
      return;
    }
    if (f.db > releaseDb) return; // still going

    const result = this._score(this.candidate, duration);
    this.candidate = null;
    this.onEvaluate(result);
    if (result.isSigh) {
      this.suspendedUntil = now + this.cooldownMs;
      this.onSigh(result);
    }
  }

  /** Reduce the current FFT frame to the four features described above. */
  _features() {
    this.analyser.getFloatFrequencyData(this.freq);

    let logSum = 0;
    let linSum = 0;
    let sqSum = 0;
    let weighted = 0;
    let count = 0;
    for (let i = this.loBin; i <= this.hiBin; i++) {
      const mag = Math.pow(10, this.freq[i] / 20) + 1e-10;
      logSum += Math.log(mag);
      linSum += mag;
      sqSum += mag * mag;
      weighted += mag * (i * this.binHz);
      count++;
    }
    const mean = linSum / count;
    const flatness = mean > 0 ? Math.exp(logSum / count) / mean : 0;
    const centroid = linSum > 0 ? weighted / linSum : 0;

    // Loudness is measured inside the band, not across the whole spectrum. A
    // door slam or a footstep is nearly all sub-250 Hz energy: on a full-band
    // measure it looks loud, and the band then contains nothing but noise
    // floor, which reads as perfectly flat and bright - exactly like breath.
    // Measuring in-band means such a knock never even opens a candidate.
    const rms = Math.sqrt(sqSum / count);
    const db = Math.max(MIN_DB, 20 * Math.log10(rms + 1e-9));

    let lowSum = 0;
    let allSum = 0;
    for (let i = 1; i <= this.hiBin; i++) {
      const mag = Math.pow(10, this.freq[i] / 20);
      if (i <= this.lowBandBin) lowSum += mag;
      allSum += mag;
    }
    const lowRatio = allSum > 0 ? lowSum / allSum : 0;

    return { db, rms, flatness, centroid, lowRatio };
  }

  /**
   * Hard gates on duration and loudness, then a weighted score over the
   * features that separate a breath from everything else in a room.
   */
  _score(candidate, duration) {
    const frames = candidate.frames;
    const fail = (reason) => ({ isSigh: false, reason, duration });

    if (duration < MIN_DURATION_MS || duration > MAX_DURATION_MS) return fail('duration');

    const peakDb = Math.max(...frames.map((f) => f.db));
    if (peakDb - candidate.floorDb < this.tuning.onsetDb + 2) return fail('too quiet');

    const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const meanFlatness = avg(frames.map((f) => f.flatness));
    const meanLowRatio = avg(frames.map((f) => f.lowRatio));
    const meanCentroid = avg(frames.map((f) => f.centroid));

    // Rumble, knocks and handling noise, rejected outright rather than scored.
    if (meanLowRatio > 0.8) return fail('low-frequency');

    // Breathy, not voiced.
    const flatnessScore = clamp01((meanFlatness - this.tuning.flatnessFloor * 0.7) /
      (this.tuning.flatnessFloor * 0.9));

    // Most of the event should be breathy, not just a moment of it.
    const breathyFrames = frames.filter((f) => f.flatness >= this.tuning.flatnessFloor).length;
    const consistencyScore = clamp01((breathyFrames / frames.length - 0.35) / 0.4);

    // A sigh swells early and trails off: the peak lands in the front half and
    // the tail is quieter than the middle.
    const peakIndex = frames.reduce((best, f, i) => (f.db > frames[best].db ? i : best), 0);
    const peakPosition = peakIndex / Math.max(1, frames.length - 1);
    const third = Math.max(1, Math.floor(frames.length / 3));
    const midEnergy = avg(frames.slice(third, third * 2).map((f) => f.rms));
    const tailEnergy = avg(frames.slice(-third).map((f) => f.rms));
    const decayRatio = midEnergy > 0 ? tailEnergy / midEnergy : 1;
    const decayScore = clamp01((0.95 - decayRatio) / 0.55) * 0.6 +
      clamp01((0.75 - peakPosition) / 0.45) * 0.4;

    // Not a thump, not rumble.
    const lowScore = clamp01((0.62 - meanLowRatio) / 0.35);
    const centroidScore = clamp01((meanCentroid - 550) / 900);

    const score =
      flatnessScore * 0.32 +
      consistencyScore * 0.18 +
      decayScore * 0.24 +
      lowScore * 0.16 +
      centroidScore * 0.10;

    return {
      isSigh: score >= this.tuning.scoreToBeat,
      score,
      duration,
      peakDb,
      meanFlatness,
      meanCentroid,
      meanLowRatio,
      decayRatio,
      reason: 'scored',
    };
  }
}

function clamp01(n) {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}
