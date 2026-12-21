/**
 * Mechanical switch audio engine powered by real microphone-recorded switch samples
 * (MIT-licensed KeyboardSounder / Mechvibes packs in ./audio/<pack>/),
 * with automatic Web Audio synth fallback if a sample has not finished loading.
 */

export const SOUND_PACK_META = {
  nk_cream: { label: "NK Cream (Creamy POM Linear)", short: "NK Cream" },
  milky_yellow: { label: "Gateron Milky Yellow (Deep Thocky Linear)", short: "Milky Yellow" },
  japanese_black: { label: "Deep Black Ink (Heavy Linear)", short: "Deep Black" },
  crystal_purple: { label: "Everglide Crystal (Bright Clacky)", short: "Bright Clacky" },
  oreo: { label: "Everglide Oreo (Poppy Tactile)", short: "Poppy Tactile" },
  mx_brown: { label: "Cherry MX Brown (Light Tactile)", short: "Light Tactile" },
  mx_blue: { label: "Cherry MX Blue (Classic Clicky)", short: "MX Blue Clicky" },
  topre_ec: { label: "Cushioned Thock (Soft Tactile)", short: "Soft Cushioned" },
  silent: { label: "Dampened Silent (Whisper Quiet)", short: "Silent" },
};

const PROFILE_TO_PACK = {
  creamy: "nk_cream",
  thocky: "milky_yellow",
  clacky: "crystal_purple",
  tactile: "oreo",
  silent: "silent",
  clicky: "mx_blue",
};

const CLIP_FILES = ["a0", "a1", "a2", "a3", "mod", "space"];

export function resolvePackId(packOrProfile) {
  if (packOrProfile && SOUND_PACK_META[packOrProfile]) return packOrProfile;
  return PROFILE_TO_PACK[packOrProfile] || "nk_cream";
}

export class SwitchSoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this._muted = false;
    this.activeVoices = 0;
    this.demoTimers = [];
    this.demoId = 0;
    this._activeDemoEnd = null;
    this._unlocked = false;
    this.rawCache = new Map(); // relative URL -> Promise<ArrayBuffer | null>
    this.decodedPacks = new Map(); // packId -> Record<string, AudioBuffer>
    this.decodingPacks = new Map(); // packId -> Promise<Record<string, AudioBuffer> | null>
    this.lastAlphaIdx = -1;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.stopDemo();
    });
  }

  get muted() {
    return this._muted;
  }

  set muted(value) {
    this._muted = Boolean(value);
    if (this.muted) this.stopDemo();
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.92, this.ctx.currentTime, 0.003);
    }
  }

  stopDemo() {
    this.demoId++; // Invalidate pending resume/decode callbacks as well as scheduled notes.
    this.demoTimers.forEach((timer) => clearTimeout(timer));
    this.demoTimers.length = 0;
    this._pendingArgs = null;
    if (this._activeDemoEnd) {
      const endCb = this._activeDemoEnd;
      this._activeDemoEnd = null;
      endCb();
    }
  }

  /** Pre-fetch raw MP3 bytes (safe before first gesture) and decode if AudioContext is ready. */
  preload(packOrProfile) {
    const packId = resolvePackId(packOrProfile);
    if (this.muted) return;
    if (this.ctx && this.ctx.state !== "closed") {
      return this._ensureDecodedPack(packId);
    }
    for (const clip of CLIP_FILES) this._fetchClip(packId, clip);
  }

  // Unlock & resume synchronously inside a user gesture; return both resume and decode promises.
  prepare(packOrProfile) {
    const ctx = this._ensureContext();
    if (!ctx) return null;
    if (!this._unlocked) {
      try {
        const silentBuf = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(ctx.destination);
        src.start(0);
        this._unlocked = true;
      } catch {
        // ignore unlock errors
      }
    }
    const resumePromise = ctx.state === "running"
      ? Promise.resolve(true)
      : ctx.resume().then(() => ctx === this.ctx && ctx.state === "running").catch(() => false);
    const decodePromise = this.preload(packOrProfile) || Promise.resolve(null);
    return { resumePromise, decodePromise };
  }

  _fetchClip(packId, clip) {
    const url = `./audio/${packId}/${clip}.mp3`;
    if (!this.rawCache.has(url)) {
      const request = fetch(url)
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.arrayBuffer();
        })
        .catch(() => {
          this.rawCache.delete(url);
          return null;
        });
      this.rawCache.set(url, request);
    }
    return this.rawCache.get(url);
  }

  _ensureDecodedPack(packId) {
    if (this.decodingPacks.has(packId)) return this.decodingPacks.get(packId);
    const ctx = this.ctx;
    if (!ctx || ctx.state === "closed") return Promise.resolve(null);

    // Keep successful clips playable even if a sibling fails. Retry missing clips
    // on the next preload or demo, without fetching on every keystroke.
    const decoded = this.decodedPacks.get(packId) || {};
    const missing = CLIP_FILES.filter((clip) => !decoded[clip]);
    if (!missing.length) return Promise.resolve(decoded);
    this.decodedPacks.set(packId, decoded);
    const promise = Promise.all(missing.map(async (clip) => {
      const raw = await this._fetchClip(packId, clip);
      if (!raw || ctx !== this.ctx || ctx.state === "closed") return;
      try {
        decoded[clip] = await ctx.decodeAudioData(raw.slice(0));
      } catch {
        this.rawCache.delete(`./audio/${packId}/${clip}.mp3`);
      }
    })).then(() => {
      if (ctx !== this.ctx) return null;
      this.decodingPacks.delete(packId);
      return decoded;
    });
    this.decodingPacks.set(packId, promise);
    return promise;
  }

  _ensureContext() {
    if (this.muted) return null;
    if (!this.ctx || this.ctx.state === "closed") {
      this.noiseBuffer = null;
      this.activeVoices = 0;
      this.decodedPacks.clear();
      this.decodingPacks.clear();
      this._resuming = false;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
      // Shared gentle limiter so fast typing / chords stay clean and warm
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.92;
      this.master.connect(comp).connect(this.ctx.destination);
    }
    if (!this.noiseBuffer && this.ctx) {
      const length = Math.floor(this.ctx.sampleRate * 0.14);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.032));
      }
      this.noiseBuffer = buffer;
    }
    return this.ctx;
  }

  /**
   * Play a mechanical keystroke sound (real recorded AudioBuffer if loaded, synth fallback otherwise).
   * @param {string} packOrProfile Sound pack id (e.g. "milky_yellow", "nk_cream") or profile ("creamy", "thocky", ...)
   * @param {"alpha"|"mod"|"space"} keyKind
   * @param {"aluminum"|"acrylic"|"polycarbonate"|"wood"|"abs"|"unspecified"} caseMaterial
   */
  play(packOrProfile = "nk_cream", keyKind = "alpha", caseMaterial = "aluminum") {
    if (this.muted || document.hidden) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.master) return;

    const packId = resolvePackId(packOrProfile);
    if (!this.decodedPacks.has(packId)) {
      this._ensureDecodedPack(packId);
    }

    if (ctx.state !== "running") {
      this._pendingArgs = [packOrProfile, keyKind, caseMaterial];
      if (this._resuming) return;
      this._resuming = true;
      ctx
        .resume()
        .then(() => {
          if (ctx !== this.ctx) return;
          this._resuming = false;
          const args = this._pendingArgs;
          this._pendingArgs = null;
          if (args && ctx.state === "running") this.play(...args);
        })
        .catch(() => {
          if (ctx !== this.ctx) return;
          this._resuming = false;
          this._pendingArgs = null;
        });
      return;
    }
    this._pendingArgs = null;

    if (this.activeVoices >= 18) return;

    const decoded = this.decodedPacks.get(packId);
    if (decoded && this._playSample(ctx, decoded, keyKind, caseMaterial)) return;
    this._playSynthFallback(ctx, packId, keyKind, caseMaterial);
  }

  _playSample(ctx, decoded, keyKind, caseMaterial) {
    let buf;
    if (keyKind === "space") {
      buf = decoded.space || decoded.mod || decoded.a0;
    } else if (keyKind === "mod") {
      buf = decoded.mod || decoded.a0;
    } else {
      // Pick one of 4 real alpha keystroke recordings without repeating the last one
      let idx = Math.floor(Math.random() * 4);
      if (idx === this.lastAlphaIdx) idx = (idx + 1) % 4;
      this.lastAlphaIdx = idx;
      buf = decoded[`a${idx}`] || decoded.a0;
    }
    buf ||= decoded.a1 || decoded.a2 || decoded.a3;
    if (!buf) return false;

    const matRate =
      caseMaterial === "wood"
        ? 0.94
        : caseMaterial === "acrylic" || caseMaterial === "polycarbonate"
          ? 0.97
          : caseMaterial === "abs"
            ? 1.03
            : 1.0;
    const microJitter = 0.975 + Math.random() * 0.05;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = matRate * microJitter;

    const gain = ctx.createGain();
    gain.gain.value = keyKind === "space" ? 1.05 : 0.95;

    this.activeVoices += 1;
    src.onended = () => {
      if (ctx === this.ctx) this.activeVoices = Math.max(0, this.activeVoices - 1);
    };

    src.connect(gain).connect(this.master);
    src.start(ctx.currentTime);
    return true;
  }

  _playSynthFallback(ctx, profile, keyKind, caseMaterial) {
    const now = ctx.currentTime;
    const out = this.master;
    let pending = 0;
    const voiceDone = () => {
      pending -= 1;
      if (pending <= 0 && ctx === this.ctx) this.activeVoices = Math.max(0, this.activeVoices - 1);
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

    const mapToPreset = {
      nk_cream: "creamy",
      milky_yellow: "thocky",
      japanese_black: "thocky",
      crystal_purple: "clacky",
      oreo: "tactile",
      mx_brown: "tactile",
      mx_blue: "clicky",
      topre_ec: "thocky",
      silent: "silent",
    };
    const key = mapToPreset[profile] || profile;
    const presets = {
      creamy: { bodyFreq: 255, bodyEnd: 115, bodyGain: 0.24, noiseFreq: 1450, noiseQ: 1.5, noiseGain: 0.22, decay: 0.055, bump: false, click: false },
      thocky: { bodyFreq: 175, bodyEnd: 78, bodyGain: 0.34, noiseFreq: 860, noiseQ: 1.9, noiseGain: 0.24, decay: 0.07, bump: false, click: false },
      clacky: { bodyFreq: 380, bodyEnd: 175, bodyGain: 0.2, noiseFreq: 2850, noiseQ: 1.4, noiseGain: 0.28, decay: 0.042, bump: false, click: false },
      tactile: { bodyFreq: 290, bodyEnd: 120, bodyGain: 0.24, noiseFreq: 1850, noiseQ: 1.7, noiseGain: 0.24, decay: 0.05, bump: true, click: false },
      silent: { bodyFreq: 145, bodyEnd: 85, bodyGain: 0.075, noiseFreq: 680, noiseQ: 1.1, noiseGain: 0.06, decay: 0.032, bump: false, click: false },
      clicky: { bodyFreq: 340, bodyEnd: 160, bodyGain: 0.18, noiseFreq: 3400, noiseQ: 2.2, noiseGain: 0.26, decay: 0.04, bump: false, click: true },
    };
    const p = presets[key] || presets.creamy;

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

    const bodyDelay = p.bump || p.click ? 0.008 : 0.0;
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(p.bodyFreq * pitch, now + bodyDelay);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, p.bodyEnd * pitch), now + bodyDelay + p.decay);
    oscGain.gain.setValueAtTime(0.001, now + bodyDelay);
    oscGain.gain.linearRampToValueAtTime(p.bodyGain * (keyKind === "space" ? 1.25 : 1.0), now + bodyDelay + 0.003);
    oscGain.gain.exponentialRampToValueAtTime(0.0008, now + bodyDelay + p.decay + 0.015);
    osc.connect(oscGain).connect(out);
    track(osc);
    osc.start(now + bodyDelay);
    osc.stop(now + bodyDelay + p.decay + 0.025);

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

  /**
   * Play a natural 5-key demo riff when clicking "Listen" on a switch card.
   * Awaits AudioContext resume first so slow mobile/Safari unlocks never drop notes,
   * and applies an independent 250 ms decode deadline for instant responsiveness.
   */
  playDemoSequence(packOrProfile = "nk_cream", caseMaterial = "aluminum", callbacks = {}) {
    this.stopDemo();
    if (this.muted || document.hidden) {
      callbacks.onError?.();
      return;
    }
    const packId = resolvePackId(packOrProfile);
    const demoId = this.demoId;
    const prep = this.prepare(packId); // Resume + unlock synchronously inside user gesture.
    if (!prep) {
      callbacks.onError?.();
      return;
    }

    const finishDemo = () => {
      if (this._activeDemoEnd === finishDemo) this._activeDemoEnd = null;
      callbacks.onEnd?.();
    };
    this._activeDemoEnd = finishDemo;
    callbacks.onStart?.();

    const startRiffClock = () => {
      let started = false;
      const runRiff = () => {
        if (started || demoId !== this.demoId || this.muted || document.hidden) return;
        started = true;
        this.play(packId, "alpha", caseMaterial);
        ["alpha", "alpha", "mod", "space"].forEach((kind, i) => {
          this.demoTimers.push(setTimeout(() => {
            if (demoId === this.demoId) this.play(packId, kind, caseMaterial);
          }, (i + 1) * 110));
        });
        this.demoTimers.push(setTimeout(() => {
          if (demoId === this.demoId) finishDemo();
        }, 560));
      };
      prep.decodePromise.then(runRiff);
      this.demoTimers.push(setTimeout(runRiff, 250));
    };

    prep.resumePromise.then((running) => {
      if (demoId !== this.demoId || this.muted || document.hidden) return;
      if (!running) {
        finishDemo();
        callbacks.onError?.();
        return;
      }
      startRiffClock();
    });
  }
}
