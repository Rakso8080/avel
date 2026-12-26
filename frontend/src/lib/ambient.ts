// Procedural ambient sound engine for the Avel Trading Pannel Focus Player.
// All sounds are generated locally with the Web Audio API — no audio files, no network.

export type AmbientSound = "rain" | "ocean" | "cafe" | "nature" | "focus";

export const AMBIENT_SOUNDS: { id: AmbientSound; label: string; blurb: string }[] = [
  { id: "rain", label: "Rain", blurb: "Soft steady rainfall" },
  { id: "ocean", label: "Ocean", blurb: "Slow surf swell" },
  { id: "cafe", label: "Café", blurb: "Warm room tone" },
  { id: "nature", label: "Nature", blurb: "Forest air and birdsong" },
  { id: "focus", label: "Focus", blurb: "Low warm drone" },
];

export class AmbientEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private nodes: AudioNode[] = [];
  private timers: number[] = [];
  private disposed = false;
  private whiteBuf: AudioBuffer | null = null;
  private brownBuf: AudioBuffer | null = null;

  get playing(): boolean {
    return this.ctx !== null;
  }

  private makeBuffer(ctx: AudioContext, kind: "white" | "brown"): AudioBuffer {
    const length = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      if (kind === "white") {
        data[i] = white * 0.6;
      } else {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
    }
    return buffer;
  }

  private noise(kind: "white" | "brown"): AudioBufferSourceNode {
    const ctx = this.ctx as AudioContext;
    if (!this.whiteBuf) this.whiteBuf = this.makeBuffer(ctx, "white");
    if (!this.brownBuf) this.brownBuf = this.makeBuffer(ctx, "brown");
    const src = ctx.createBufferSource();
    src.buffer = kind === "white" ? this.whiteBuf : this.brownBuf;
    src.loop = true;
    this.nodes.push(src);
    return src;
  }

  private lfo(freq: number, depth: number, target: AudioParam, base: number): void {
    const ctx = this.ctx as AudioContext;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = depth;
    osc.connect(gain).connect(target);
    target.value = base;
    osc.start();
    this.nodes.push(osc, gain);
  }

  private chain(...nodes: AudioNode[]): void {
    for (let i = 0; i < nodes.length - 1; i += 1) nodes[i].connect(nodes[i + 1]);
  }

  start(sound: AmbientSound, volume: number): void {
    this.stop();
    this.disposed = false;
    const Ctor: typeof AudioContext | undefined = typeof window !== "undefined" ? window.AudioContext || (window as any).webkitAudioContext : undefined;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;
    master.gain.linearRampToValueAtTime(Math.max(0.0001, Math.min(1, volume)), ctx.currentTime + 0.7);
    if (ctx.state === "suspended") void ctx.resume();

    if (sound === "rain") {
      const src = this.noise("white");
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 1100;
      const shelf = ctx.createBiquadFilter();
      shelf.type = "lowpass";
      shelf.frequency.value = 7000;
      const g = ctx.createGain();
      g.gain.value = 0.24;
      this.chain(src, hp, shelf, g, master);
      src.start();
      const low = this.noise("brown");
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 380;
      const g2 = ctx.createGain();
      g2.gain.value = 0.1;
      this.chain(low, lp, g2, master);
      low.start();
    } else if (sound === "ocean") {
      const src = this.noise("brown");
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 0.4;
      this.lfo(0.08, 190, lp.frequency, 430);
      const g = ctx.createGain();
      this.lfo(0.11, 0.09, g.gain, 0.24);
      this.chain(src, lp, g, master);
      src.start();
      const foam = this.noise("white");
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1800;
      bp.Q.value = 0.5;
      const fg = ctx.createGain();
      this.lfo(0.11, 0.035, fg.gain, 0.045);
      this.chain(foam, bp, fg, master);
      foam.start();
    } else if (sound === "cafe") {
      const src = this.noise("white");
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 380;
      bp.Q.value = 0.55;
      const g = ctx.createGain();
      g.gain.value = 0.16;
      this.chain(src, bp, g, master);
      src.start();
      const air = this.noise("brown");
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1400;
      const ag = ctx.createGain();
      ag.gain.value = 0.09;
      this.chain(air, lp, ag, master);
      air.start();
      const clink = () => {
        if (this.disposed || !this.ctx) return;
        const c = this.ctx;
        const t = c.currentTime;
        const osc = c.createOscillator();
        const og = c.createGain();
        osc.type = "triangle";
        osc.frequency.value = 1700 + Math.random() * 1100;
        og.gain.setValueAtTime(0, t);
        og.gain.linearRampToValueAtTime(0.022, t + 0.01);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        osc.connect(og).connect(master);
        osc.start(t);
        osc.stop(t + 0.55);
        this.timers.push(window.setTimeout(clink, 3500 + Math.random() * 6500));
      };
      this.timers.push(window.setTimeout(clink, 1800));
    } else if (sound === "nature") {
      const src = this.noise("white");
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 2400;
      bp.Q.value = 0.45;
      const g = ctx.createGain();
      g.gain.value = 0.075;
      this.chain(src, bp, g, master);
      src.start();
      const wind = this.noise("brown");
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      this.lfo(0.07, 120, lp.frequency, 330);
      const wg = ctx.createGain();
      wg.gain.value = 0.14;
      this.chain(wind, lp, wg, master);
      wind.start();
      const chirp = () => {
        if (this.disposed || !this.ctx) return;
        const c = this.ctx;
        const notes = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < notes; i += 1) {
          const t = c.currentTime + i * 0.17;
          const osc = c.createOscillator();
          const og = c.createGain();
          osc.type = "sine";
          const base = 2050 + Math.random() * 700;
          osc.frequency.setValueAtTime(base, t);
          osc.frequency.exponentialRampToValueAtTime(base * 1.28, t + 0.07);
          osc.frequency.exponentialRampToValueAtTime(base * 0.94, t + 0.14);
          og.gain.setValueAtTime(0, t);
          og.gain.linearRampToValueAtTime(0.035, t + 0.02);
          og.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
          osc.connect(og).connect(master);
          osc.start(t);
          osc.stop(t + 0.18);
        }
        this.timers.push(window.setTimeout(chirp, 4500 + Math.random() * 8000));
      };
      this.timers.push(window.setTimeout(chirp, 2200));
    } else {
      const drone = (freq: number, gainValue: number) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.value = gainValue;
        const trem = ctx.createOscillator();
        const tg = ctx.createGain();
        trem.frequency.value = 0.09;
        tg.gain.value = gainValue * 0.25;
        trem.connect(tg).connect(g.gain);
        trem.start();
        this.chain(osc, g, master);
        osc.start();
        this.nodes.push(osc, g, trem, tg);
      };
      drone(110, 0.05);
      drone(164.81, 0.032);
      drone(220, 0.018);
      const src = this.noise("brown");
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 260;
      const g = ctx.createGain();
      g.gain.value = 0.16;
      this.chain(src, lp, g, master);
      src.start();
    }
  }

  setVolume(volume: number): void {
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(Math.max(0.0001, Math.min(1, volume)), this.ctx.currentTime, 0.08);
    }
  }

  stop(): void {
    this.disposed = true;
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    const ctx = this.ctx;
    const master = this.master;
    const nodes = this.nodes;
    this.ctx = null;
    this.master = null;
    this.nodes = [];
    this.whiteBuf = null;
    this.brownBuf = null;
    if (!ctx) return;
    try {
      if (master) master.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
    } catch {
      /* ignore */
    }
    window.setTimeout(() => {
      for (const n of nodes) {
        try {
          if ("stop" in n && typeof (n as AudioScheduledSourceNode).stop === "function") (n as AudioScheduledSourceNode).stop();
        } catch {
          /* ignore */
        }
        try {
          n.disconnect();
        } catch {
          /* ignore */
        }
      }
      try {
        void ctx.close();
      } catch {
        /* ignore */
      }
    }, 260);
  }
}
