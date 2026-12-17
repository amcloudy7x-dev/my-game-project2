export type Rng = () => number;

export function createRng(seed: number): Rng {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2D(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class ValueNoise2D {
  private readonly seed: number;

  constructor(seed: number) {
    this.seed = seed | 0;
  }

  public sample(x: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;

    const u = fx * fx * (3 - 2 * fx);
    const v = fz * fz * (3 - 2 * fz);

    const a = hash2D(ix, iz, this.seed);
    const b = hash2D(ix + 1, iz, this.seed);
    const c = hash2D(ix, iz + 1, this.seed);
    const d = hash2D(ix + 1, iz + 1, this.seed);

    const lerp1 = a + (b - a) * u;
    const lerp2 = c + (d - c) * u;
    return (lerp1 + (lerp2 - lerp1) * v) * 2 - 1;
  }

  public fbm(
    x: number,
    z: number,
    octaves = 4,
    lacunarity = 2.02,
    gain = 0.5,
  ): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.sample(x * freq, z * freq);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / (norm || 1);
  }

  public ridged(x: number, z: number, octaves = 3): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      const n = 1 - Math.abs(this.sample(x * freq, z * freq));
      sum += amp * (n * n);
      norm += amp;
      amp *= 0.5;
      freq *= 2.05;
    }
    return sum / (norm || 1);
  }
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1)));
  return t * t * (3 - 2 * t);
}
