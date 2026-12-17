/**
 * Procedural Web Audio synthesizer for ocean/lake/river surface ambience,
 * lowpass underwater immersion, and soft bubble pops while swimming.
 * Zero external audio files; unlocks safely on first user gesture.
 */
export class ProceduralWaterAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private surfGain: GainNode | null = null;
  private surfFilter: BiquadFilterNode | null = null;
  private muted = false;
  private unlocked = false;
  private bubbleCooldown = 0.6;
  private disposed = false;

  public unlock(): void {
    if (this.disposed || this.unlocked || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.28;
      master.connect(ctx.destination);

      // 2-second pink/brownian filtered noise buffer for wave wash & underwater ambience
      const length = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.035 * white) / 1.035;
        data[i] = lastOut * 3.1;
      }

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 800;
      filter.Q.value = 0.7;

      const surfGain = ctx.createGain();
      surfGain.gain.value = 0.0001;

      src.connect(filter);
      filter.connect(surfGain);
      surfGain.connect(master);
      src.start();

      this.ctx = ctx;
      this.masterGain = master;
      this.surfFilter = filter;
      this.surfGain = surfGain;
      this.unlocked = true;
    } catch {
      // Safe fallback in restricted headless audio environments
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : 0.28,
        this.ctx.currentTime,
        0.06,
      );
    }
  }

  public setPaused(paused: boolean): void {
    if (!this.ctx || this.disposed) return;
    if (paused && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    } else if (!paused && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  private triggerBubblePop(now: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    try {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const baseFreq = 260 + Math.random() * 280;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.85, now + 0.085);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.045, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.12);
    } catch {
      // Ignore audio node scheduling errors
    }
  }

  public update(
    delta: number,
    elapsedSec: number,
    submersionBlend: number,
    nearWaterFactor: number,
    speed: number,
  ): void {
    if (
      this.disposed ||
      !this.unlocked ||
      !this.ctx ||
      !this.surfGain ||
      !this.surfFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const wavePulse = 0.72 + 0.28 * Math.sin(elapsedSec * 0.85);
    const aboveVol = nearWaterFactor * 0.16 * wavePulse * (1 - submersionBlend);
    const uwVol = submersionBlend * (0.22 + Math.min(0.14, speed * 0.015));
    const targetVol = Math.max(0.0001, aboveVol + uwVol);

    const targetCutoff = 920 * (1 - submersionBlend) + 270 * submersionBlend;
    this.surfGain.gain.setTargetAtTime(targetVol, now, 0.08);
    this.surfFilter.frequency.setTargetAtTime(targetCutoff, now, 0.08);

    if (submersionBlend > 0.45 && speed > 1.2 && !this.muted) {
      this.bubbleCooldown -= delta;
      if (this.bubbleCooldown <= 0) {
        this.bubbleCooldown = 0.28 + Math.random() * 0.45;
        this.triggerBubblePop(now);
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.surfGain = null;
    this.surfFilter = null;
  }
}
