/**
 * Web Audio API mechanical switch acoustic synthesizer.
 * Models key downstroke (stem impact + housing resonance + optional tactile bump/click bar)
 * and subtle keycap upstroke, with deeper stabilized acoustics for Spacebar / Enter / Shift.
 */

export class SwitchSoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.activeVoices = 0;
    this.demoTimers = [];
    this._unlockBound = false;
    this._installUnlock();
  }

  /**
   * iOS / Android browsers keep an AudioContext "suspended" until it is resumed *inside* a user gesture.
   * Listen once for the first real gesture anywhere on the page, create + resume the context and play a
   * one-sample silent buffer (the classic iOS unlock). After that every later sound is allowed.
   */
  _installUnlock() {
    if (this._unlockBound || typeof window === "undefined") return;
    this._unlockBound = true;
    const events = ["pointerdown", "touchend", "mousedown", "keydown"];
    const unlock = () => {
      const ctx = this._ensureContext();
      if (!ctx) return;
      try {
        const buf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // ignore
      }
      if (ctx.state === "running") {
        events.forEach((ev) => window.removeEventListener(ev, unlock, true));
      }
    };
    events.forEach((ev) => window.addEventListener(ev, unlock, { capture: true, passive: true }));
    // Coming back to the tab/app (iOS can leave the context "interrupted"): resume on the next gesture
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.ctx && this.ctx.state !== "running") {
        this.ctx.resume().catch(() => {});
      }
    });
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
      // One shared output chain: gentle limiter so that fast typing / chords can never clip or get harsh
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(comp).connect(this.ctx.destination);
    }
    // "suspended" (autoplay policy) and "interrupted" (iOS phone call / app switch) both need a resume
    if (this.ctx.state !== "running") {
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
    if (!ctx || !this.master) return;
    // Not unlocked yet (the very first gesture is still resuming the context): remember only the latest key and
    // play it once the context is running, instead of dropping it or queueing a burst of stale sounds.
    if (ctx.state !== "running") {
      this._pendingArgs = [profile, keyKind, caseMaterial];
      ctx
        .resume()
        .then(() => {
          const args = this._pendingArgs;
          this._pendingArgs = null;
          if (args && ctx.state === "running") this.play(...args);
        })
        .catch(() => {});
      return;
    }
    // Cap polyphony: a held-down key or a button-mash can never pile up hundreds of live nodes
    if (this.activeVoices >= 18) return;

    const now = ctx.currentTime;
    const out = this.master;
    let pending = 0;
    const voiceDone = () => {
      pending -= 1;
      if (pending <= 0) this.activeVoices = Math.max(0, this.activeVoices - 1);
    };
    this.activeVoices += 1;
    const track = (node) => {
      pending += 1;
      node.onended = voiceDone;
    };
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
      transientOsc.connect(transientGain).connect(out);
      track(transientOsc);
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
    osc.connect(oscGain).connect(out);
    track(osc);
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

      noise.connect(filter).connect(nGain).connect(out);
      track(noise);
      noise.start(now + bodyDelay);
      noise.stop(now + bodyDelay + p.decay + 0.02);
    }
  }

  /** Play a cheerful 5-key demo riff when clicking "Hear" on a switch card (restarts cleanly if clicked again). */
  playDemoSequence(profile = "creamy", caseMaterial = "aluminum") {
    this.demoTimers.forEach((t) => clearTimeout(t));
    this.demoTimers = [];
    // Make sure the context is created/resumed inside this click, then fire the riff
    this._ensureContext();
    const seq = ["alpha", "alpha", "alpha", "mod", "space"];
    seq.forEach((kind, i) => {
      this.demoTimers.push(setTimeout(() => this.play(profile, kind, caseMaterial), i * 95));
    });
  }
}
