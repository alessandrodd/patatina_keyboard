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
    this.rawCache = new Map(); // packId -> Promise<Record<string, ArrayBuffer>>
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
    this.demoTimers.forEach((timer) => clearTimeout(timer));
    this.demoTimers.length = 0;
    this._pendingArgs = null;
  }

  /** Pre-fetch raw MP3 bytes (safe before first gesture) and decode if AudioContext is ready. */
  preload(packOrProfile) {
    const packId = resolvePackId(packOrProfile);
    this._fetchRawPack(packId);
    if (this.ctx && this.ctx.state !== "closed") {
      this._ensureDecodedPack(packId);
    }
  }

  // Prepare on a sound-producing gesture, or on typing-field focus before the software keyboard opens.
  prepare(packOrProfile) {
    const ctx = this._ensureContext();
    if (packOrProfile) this.preload(packOrProfile);
    if (ctx && ctx.state !== "running") ctx.resume().catch(() => {});
  }

  _fetchRawPack(packId) {
    if (this.rawCache.has(packId)) return this.rawCache.get(packId);
    const promise = Promise.all(
      CLIP_FILES.map(async (clip) => {
        const resp = await fetch(`./audio/${packId}/${clip}.mp3`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return [clip, await resp.arrayBuffer()];
      })
    )
      .then((entries) => Object.fromEntries(entries))
      .catch(() => null);
    this.rawCache.set(packId, promise);
    return promise;
  }

  _ensureDecodedPack(packId) {
    if (this.decodedPacks.has(packId)) return Promise.resolve(this.decodedPacks.get(packId));
    if (this.decodingPacks.has(packId)) return this.decodingPacks.get(packId);
    const ctx = this.ctx;
    if (!ctx || ctx.state === "closed") return Promise.resolve(null);

    const promise = this._fetchRawPack(packId)
      .then(async (rawMap) => {
        if (!rawMap || !this.ctx || this.ctx.state === "closed") return null;
        const decoded = {};
        await Promise.all(
          CLIP_FILES.map(async (clip) => {
            const buf = rawMap[clip];
            if (!buf) return;
            // slice(0) clones the ArrayBuffer because decodeAudioData detaches it
            decoded[clip] = await this.ctx.decodeAudioData(buf.slice(0));
          })
        );
        if (decoded.a0) {
          this.decodedPacks.set(packId, decoded);
          return decoded;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        this.decodingPacks.delete(packId);
      });
    this.decodingPacks.set(packId, promise);
    return promise;
  }

  _ensureContext() {
    if (this.muted) return null;
    if (!this.ctx || this.ctx.state === "closed") {
      this.noiseBuffer = null;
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
          this._resuming = false;
          const args = this._pendingArgs;
          this._pendingArgs = null;
          if (args && ctx.state === "running") this.play(...args);
        })
        .catch(() => {
          this._resuming = false;
          this._pendingArgs = null;
        });
      return;
    }
    this._pendingArgs = null;

    if (this.activeVoices >= 18) return;

    const decoded = this.decodedPacks.get(packId);
    if (decoded) {
      this._playSample(ctx, decoded, keyKind, caseMaterial);
    } else {
      this._playSynthFallback(ctx, packOrProfile, keyKind, caseMaterial);
    }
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
    if (!buf) return;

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
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    };

    src.connect(gain).connect(this.master);
    src.start(ctx.currentTime);
  }

  _playSynthFallback(ctx, profile, keyKind, caseMaterial) {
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
   * Play a natural 5-key demo riff when clicking "Hear" on a switch card.
   * Awaits decoding of the real switch pack briefly (if not yet decoded) so even the first click plays the real recording!
   */
  playDemoSequence(packOrProfile = "nk_cream", caseMaterial = "aluminum") {
    this.stopDemo();
    if (this.muted || document.hidden || !this._ensureContext()) return;
    const packId = resolvePackId(packOrProfile);

    const runRiff = () => {
      if (this.muted || document.hidden) return;
      this.play(packId, "alpha", caseMaterial);
      ["alpha", "alpha", "mod", "space"].forEach((kind, i) => {
        this.demoTimers.push(setTimeout(() => this.play(packId, kind, caseMaterial), (i + 1) * 105));
      });
    };

    if (this.decodedPacks.has(packId)) {
      runRiff();
    } else {
      // Decode real MP3 samples first (takes ~20-60ms locally/CDN); fall back if slow
      let started = false;
      const startOnce = () => {
        if (started) return;
        started = true;
        runRiff();
      };
      this._ensureDecodedPack(packId).then(startOnce);
      this.demoTimers.push(setTimeout(startOnce, 250));
    }
  }
}
