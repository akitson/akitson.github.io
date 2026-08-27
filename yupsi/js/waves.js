/**
 * WaveField
 *
 * The ambient background: layered sine waves that drift on their own and
 * swell with whatever the microphone is hearing, so the app visibly listens.
 * Also used, dimmed and still, behind the main menu.
 */

const LAYERS = [
  { amp: 26, len: 0.9, speed: 0.16, y: 0.66, alpha: 0.26, hue: 176 },
  { amp: 34, len: 0.6, speed: -0.11, y: 0.70, alpha: 0.21, hue: 196 },
  { amp: 22, len: 1.5, speed: 0.23, y: 0.74, alpha: 0.20, hue: 262 },
  { amp: 44, len: 0.4, speed: -0.07, y: 0.78, alpha: 0.14, hue: 214 },
];

export class WaveField {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.level = 0;
    this.smoothLevel = 0;
    this.energy = 0.18; // overall intensity: low on the menu, high in session
    this.targetEnergy = 0.18;
    this.pulse = 0;
    this.t = 0;
    this.raf = null;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this._resize = this._resize.bind(this);
    this._frame = this._frame.bind(this);
    window.addEventListener('resize', this._resize);
    this._resize();
  }

  start() {
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this._frame);
    }
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  setLevel(level) {
    this.level = level;
  }

  setEnergy(energy) {
    this.targetEnergy = energy;
  }

  /** A ripple that runs through the waves when a sigh is heard. */
  ping() {
    this.pulse = 1;
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = w;
    this.h = h;
  }

  _frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.raf = requestAnimationFrame(this._frame);

    this.t += dt * (this.reduceMotion ? 0.35 : 1);
    this.smoothLevel += (this.level - this.smoothLevel) * Math.min(1, dt * 6);
    this.energy += (this.targetEnergy - this.energy) * Math.min(1, dt * 2);
    this.pulse = Math.max(0, this.pulse - dt * 0.55);

    this._draw();
  }

  _draw() {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);

    // A slow breath of its own, so the field is never quite still.
    const breath = 0.5 + 0.5 * Math.sin(this.t * 0.32);
    const drive = this.energy * (0.55 + this.smoothLevel * 1.5 + this.pulse * 0.9);
    const scale = Math.min(w, h) / 420;

    // Soft glow behind the waves.
    const glow = ctx.createRadialGradient(
      w / 2, h * 0.70, 0,
      w / 2, h * 0.70, Math.max(w, h) * 0.55
    );
    const glowAlpha = 0.05 + drive * 0.16 + breath * 0.02;
    glow.addColorStop(0, `hsla(196, 80%, 62%, ${glowAlpha})`);
    glow.addColorStop(1, 'hsla(196, 80%, 62%, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < LAYERS.length; i++) {
      const layer = LAYERS[i];
      const amp = layer.amp * scale * (0.35 + drive * 1.35) * (0.85 + breath * 0.3);
      const baseY = h * layer.y;
      const wavelength = w * layer.len;
      const phase = this.t * layer.speed * 3 + i;
      const alpha = layer.alpha * (0.5 + this.energy * 0.9);

      ctx.beginPath();
      ctx.moveTo(0, h);
      ctx.lineTo(0, baseY);
      const step = Math.max(3, w / 160);
      for (let x = 0; x <= w; x += step) {
        const k = (x / wavelength) * Math.PI * 2;
        const y = baseY +
          Math.sin(k + phase) * amp +
          Math.sin(k * 2.3 - phase * 1.7) * amp * 0.28;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, baseY - amp * 2, 0, h);
      grad.addColorStop(0, `hsla(${layer.hue}, 84%, 68%, ${alpha})`);
      grad.addColorStop(1, `hsla(${layer.hue + 20}, 70%, 40%, 0)`);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      for (let x = 0; x <= w; x += step) {
        const k = (x / wavelength) * Math.PI * 2;
        const y = baseY +
          Math.sin(k + phase) * amp +
          Math.sin(k * 2.3 - phase * 1.7) * amp * 0.28;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `hsla(${layer.hue}, 92%, 78%, ${alpha * 1.5})`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._resize);
  }
}
