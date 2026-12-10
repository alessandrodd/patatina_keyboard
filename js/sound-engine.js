/**
 * Web Audio API mechanical switch acoustic synthesizer.
 * Models key downstroke (stem impact + housing resonance + optional tactile bump/click bar)
 * and subtle keycap upstroke, with deeper stabilized acoustics for Spacebar / Enter / Shift.
 */

export class SwitchSoundEngine {
  constructor() {
    this.ctx = null;
    this.noiseBuffer = null;
    this.muted = false;
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const length = Math.floor(this.ctx.sampleRate * 0.14);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        // Slightly pink-weighted impulse noise
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.032));
      }
      this.noiseBuffer = buffer;
    }
    return this.ctx;
  }

  /**
   * Play a mechanical keystroke sound.
   * @param {"creamy"|"thocky"|"clacky"|"tactile"|"silent"|"clicky"} profile
   * @param {"alpha"|"mod"|"space"} keyKind
   * @param {"aluminum"|"acrylic"|"polycarbonate"|"wood"|"abs"} caseMaterial
   */
  play(profile = "creamy", keyKind = "alpha", caseMaterial = "aluminum") {
    if (this.muted) return;
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;
    const sizePitch = keyKind === "space" ? 0.72 : keyKind === "mod" ? 0.87 : 1.0;
    const matPitch =
      caseMaterial === "wood"
        ? 0.86
        : caseMaterial === "acrylic" || caseMaterial === "polycarbonate"
          ? 0.93
          : caseMaterial === "abs"
            ? 1.06
            : 1.0;
    const pitch = jitter * sizePitch * matPitch;

    const presets = {
      creamy: {
        bodyFreq: 255,
        bodyEnd: 115,
        bodyGain: 0.24,
        noiseFreq: 1450,
        noiseQ: 1.5,
        noiseGain: 0.22,
        decay: 0.055,
        bump: false,
        click: false,
      },
      thocky: {
        bodyFreq: 175,
        bodyEnd: 78,
        bodyGain: 0.34,
        noiseFreq: 860,
        noiseQ: 1.9,
        noiseGain: 0.24,
        decay: 0.07,
        bump: false,
        click: false,
      },
      clacky: {
        bodyFreq: 380,
        bodyEnd: 175,
        bodyGain: 0.2,
        noiseFreq: 2850,
        noiseQ: 1.4,
        noiseGain: 0.28,
        decay: 0.042,
        bump: false,
        click: false,
      },
      tactile: {
        bodyFreq: 290,
        bodyEnd: 120,
        bodyGain: 0.24,
        noiseFreq: 1850,
        noiseQ: 1.7,
        noiseGain: 0.24,
        decay: 0.05,
        bump: true,
        click: false,
      },
      silent: {
        bodyFreq: 145,
        bodyEnd: 85,
        bodyGain: 0.075,
        noiseFreq: 680,
        noiseQ: 1.1,
        noiseGain: 0.06,
        decay: 0.032,
        bump: false,
        click: false,
      },
      clicky: {
        bodyFreq: 340,
        bodyEnd: 160,
        bodyGain: 0.18,
        noiseFreq: 3400,
        noiseQ: 2.2,
        noiseGain: 0.26,
        decay: 0.04,
        bump: false,
        click: true,
      },
    };

    const p = presets[profile] || presets.creamy;

    // 1. Optional tactile bump / click-jacket transient right before bottom-out
    if (p.bump || p.click) {
      const transientOsc = ctx.createOscillator();
      const transientGain = ctx.createGain();
      transientOsc.type = p.click ? "square" : "triangle";
      const tFreq = (p.click ? 4200 : 1250) * jitter;
      transientOsc.frequency.setValueAtTime(tFreq, now);
      transientOsc.frequency.exponentialRampToValueAtTime(tFreq * 0.45, now + (p.click ? 0.014 : 0.011));
      transientGain.gain.setValueAtTime(p.click ? 0.14 : 0.09, now);
      transientGain.gain.exponentialRampToValueAtTime(0.0008, now + (p.click ? 0.016 : 0.013));
      transientOsc.connect(transientGain).connect(ctx.destination);
      transientOsc.start(now);
      transientOsc.stop(now + 0.02);
    }

    // 2. Housing & plate body thump (oscillator pitch drop)
    const bodyDelay = p.bump || p.click ? 0.008 : 0.0;
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(p.bodyFreq * pitch, now + bodyDelay);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, p.bodyEnd * pitch),
      now + bodyDelay + p.decay
    );
    oscGain.gain.setValueAtTime(0.001, now + bodyDelay);
    oscGain.gain.linearRampToValueAtTime(
      p.bodyGain * (keyKind === "space" ? 1.25 : 1.0),
      now + bodyDelay + 0.003
    );
    oscGain.gain.exponentialRampToValueAtTime(0.0008, now + bodyDelay + p.decay + 0.015);
    osc.connect(oscGain).connect(ctx.destination);
    osc.start(now + bodyDelay);
    osc.stop(now + bodyDelay + p.decay + 0.025);

    // 3. Stem & keycap material transient (bandpass-filtered noise)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(p.noiseFreq * pitch, now + bodyDelay);
      filter.Q.setValueAtTime(p.noiseQ, now + bodyDelay);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(p.noiseGain, now + bodyDelay);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + bodyDelay + p.decay);

      noise.connect(filter).connect(nGain).connect(ctx.destination);
      noise.start(now + bodyDelay);
      noise.stop(now + bodyDelay + p.decay + 0.02);
    }
  }

  /** Play a cheerful 5-key demo riff when clicking "Hear" on a switch card. */
  playDemoSequence(profile = "creamy", caseMaterial = "aluminum") {
    const seq = ["alpha", "alpha", "alpha", "mod", "space"];
    seq.forEach((kind, i) => {
      setTimeout(() => this.play(profile, kind, caseMaterial), i * 95);
    });
  }
}
