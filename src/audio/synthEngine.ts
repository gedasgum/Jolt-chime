import type { VoiceType } from '../core/catalog';

export interface NoteTriggerParams {
  freq: number;
  voice: VoiceType;
  gain: number;
  pan: number;
}

const MAX_ACTIVE_VOICES = 28;

export class SynthEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private muted = false;
  private activeVoices = 0;
  private readonly readyListeners = new Set<() => void>();

  onReady(cb: () => void): () => void {
    if (this.isReady()) {
      cb();
      return () => {};
    }
    this.readyListeners.add(cb);
    return () => {
      this.readyListeners.delete(cb);
    };
  }

  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.18;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : 0.72;

      const reverbNode = ctx.createConvolver();
      reverbNode.buffer = this.createReverbImpulse(ctx, 2.0, 2.8);

      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 0.28;

      compressor.connect(masterGain);
      reverbSend.connect(reverbNode);
      reverbNode.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.compressor = compressor;
      this.masterGain = masterGain;
      this.reverbNode = reverbNode;
      this.reverbSend = reverbSend;
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (this.isReady()) {
      for (const cb of this.readyListeners) {
        cb();
      }
      this.readyListeners.clear();
    }
  }

  private createReverbImpulse(
    ctx: AudioContext,
    durationSec: number,
    decay: number
  ): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    return buffer;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.015);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  isReady(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  triggerNote({ freq, voice, gain, pan }: NoteTriggerParams): void {
    if (
      this.muted ||
      !this.ctx ||
      !this.compressor ||
      !this.reverbSend ||
      this.ctx.state !== 'running'
    ) {
      return;
    }
    if (gain <= 0.01 || this.activeVoices >= MAX_ACTIVE_VOICES) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-0.9, Math.min(0.9, pan)), now);
    panner.connect(this.compressor);
    panner.connect(this.reverbSend);

    const safeFreq = Math.max(45, Math.min(4200, freq));
    const amp = Math.max(0.02, Math.min(0.45, gain * 0.34));

    switch (voice) {
      case 'bell':
        this.playBell(ctx, panner, now, safeFreq, amp);
        break;
      case 'chime':
        this.playChime(ctx, panner, now, safeFreq, amp);
        break;
      case 'marimba':
        this.playMarimba(ctx, panner, now, safeFreq, amp);
        break;
      case 'bass':
        this.playBass(ctx, panner, now, safeFreq * 0.5, amp * 1.15);
        break;
      case 'sparkle':
        this.playSparkle(ctx, panner, now, safeFreq * 2, amp * 0.78);
        break;
    }
  }

  private trackOsc(osc: OscillatorNode, stopAt: number, cleanupNodes: AudioNode[]): void {
    this.activeVoices += 1;
    osc.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      for (const node of cleanupNodes) {
        node.disconnect();
      }
    };
    osc.stop(stopAt);
  }

  private playBell(
    ctx: AudioContext,
    out: AudioNode,
    now: number,
    freq: number,
    amp: number
  ): void {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(freq, now);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(freq * 2.0, now);
    modGain.gain.setValueAtTime(freq * 0.7, now);
    modGain.gain.exponentialRampToValueAtTime(1, now + 0.32);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp, now + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(out);

    carrier.start(now);
    mod.start(now);
    mod.stop(now + 0.8);
    this.trackOsc(carrier, now + 0.8, [carrier, mod, modGain, env, out]);
  }

  private playChime(
    ctx: AudioContext,
    out: AudioNode,
    now: number,
    freq: number,
    amp: number
  ): void {
    const fundamental = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const overtoneGain = ctx.createGain();
    const env = ctx.createGain();

    fundamental.type = 'sine';
    fundamental.frequency.setValueAtTime(freq, now);

    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2.756, now);
    overtoneGain.gain.setValueAtTime(0.32, now);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp * 0.9, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);

    fundamental.connect(env);
    overtone.connect(overtoneGain);
    overtoneGain.connect(env);
    env.connect(out);

    fundamental.start(now);
    overtone.start(now);
    overtone.stop(now + 0.65);
    this.trackOsc(fundamental, now + 1.08, [fundamental, overtone, overtoneGain, env, out]);
  }

  private playMarimba(
    ctx: AudioContext,
    out: AudioNode,
    now: number,
    freq: number,
    amp: number
  ): void {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(5000, freq * 4.5), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 1.4), now + 0.16);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp * 1.15, now + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    osc.connect(filter);
    filter.connect(env);
    env.connect(out);

    osc.start(now);
    this.trackOsc(osc, now + 0.36, [osc, filter, env, out]);
  }

  private playBass(
    ctx: AudioContext,
    out: AudioNode,
    now: number,
    freq: number,
    amp: number
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    const baseFreq = Math.max(52, freq);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 1.85, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.065);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp, now + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

    osc.connect(env);
    env.connect(out);

    osc.start(now);
    this.trackOsc(osc, now + 0.55, [osc, env, out]);
  }

  private playSparkle(
    ctx: AudioContext,
    out: AudioNode,
    now: number,
    freq: number,
    amp: number
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(Math.min(3800, freq), now);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(amp, now + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc.connect(env);
    env.connect(out);

    osc.start(now);
    this.trackOsc(osc, now + 0.26, [osc, env, out]);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.compressor = null;
    this.masterGain = null;
    this.reverbNode = null;
    this.reverbSend = null;
    this.activeVoices = 0;
  }
}
