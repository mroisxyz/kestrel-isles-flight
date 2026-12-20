// Synthesised sound: engine drone, wind rush, ring chime and touchdown chirp (Web Audio, no files).

export class SoundBoard {
  constructor() {
    this.ctx = null;
  }
  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.master = c.createGain();
    this.master.gain.value = 0.35;
    this.master.connect(c.destination);
    this.engine = c.createOscillator();
    this.engine.type = 'sawtooth';
    this.engine2 = c.createOscillator();
    this.engine2.type = 'square';
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 600;
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0.12;
    this.engine.connect(lp);
    this.engine2.connect(lp);
    lp.connect(this.engineGain).connect(this.master);
    this.engine.start();
    this.engine2.start();
    const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = noise.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      d[i] = seed / 2147483648 - 1;
    }
    this.wind = c.createBufferSource();
    this.wind.buffer = noise;
    this.wind.loop = true;
    this.windFilter = c.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 800;
    this.windGain = c.createGain();
    this.windGain.gain.value = 0;
    this.wind.connect(this.windFilter).connect(this.windGain).connect(this.master);
    this.wind.start();
  }
  update(throttle, speed, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 55 + throttle * 75 + speed * 0.2;
    this.engine.frequency.setTargetAtTime(f, t, 0.1);
    this.engine2.frequency.setTargetAtTime(f * 0.501, t, 0.1);
    this.engineGain.gain.setTargetAtTime(active ? 0.06 + throttle * 0.1 : 0.02, t, 0.2);
    this.windGain.gain.setTargetAtTime(active ? Math.min(0.25, speed / 400) : 0, t, 0.3);
    this.windFilter.frequency.setTargetAtTime(400 + speed * 10, t, 0.3);
  }
  blip(freqs, dur = 0.18, type = 'triangle', vol = 0.3) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    freqs.forEach((f, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * dur * 0.6);
      g.gain.linearRampToValueAtTime(vol, t + i * dur * 0.6 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * dur * 0.6 + dur);
      o.connect(g).connect(this.master);
      o.start(t + i * dur * 0.6);
      o.stop(t + i * dur * 0.6 + dur + 0.05);
    });
  }
  ring() {
    this.blip([880, 1320, 1760]);
  }
  touchdown() {
    this.blip([180, 140], 0.12, 'sawtooth', 0.15);
  }
  crash() {
    this.blip([120, 80, 50], 0.5, 'sawtooth', 0.4);
  }
  warn() {
    this.blip([660], 0.12, 'square', 0.12);
  }
}
