/**
 * Minimal mesh builder for original procedural models: boxes and cylinders with flat normals, grouped by
 * material. Units are metres, Y up, origin at the footprint center on the floor.
 */
export const MATERIALS = {
  steel: { color: [0.16, 0.33, 0.62], metallic: 0.6, roughness: 0.45 },
  beam: { color: [0.93, 0.45, 0.1], metallic: 0.4, roughness: 0.5 },
  frame: { color: [0.42, 0.45, 0.5], metallic: 0.7, roughness: 0.4 },
  dark: { color: [0.13, 0.14, 0.16], metallic: 0.2, roughness: 0.7 },
  belt: { color: [0.05, 0.05, 0.06], metallic: 0.0, roughness: 0.9 },
  safety: { color: [0.96, 0.78, 0.1], metallic: 0.1, roughness: 0.6 },
  panel: { color: [0.82, 0.84, 0.86], metallic: 0.3, roughness: 0.5 },
  wood: { color: [0.62, 0.45, 0.26], metallic: 0.0, roughness: 0.9 },
  carton: { color: [0.74, 0.6, 0.42], metallic: 0.0, roughness: 0.95 },
  green: { color: [0.13, 0.55, 0.32], metallic: 0.2, roughness: 0.6 },
  red: { color: [0.75, 0.12, 0.12], metallic: 0.2, roughness: 0.6 },
  white: { color: [0.94, 0.95, 0.96], metallic: 0.0, roughness: 0.6 },
  concrete: { color: [0.55, 0.56, 0.58], metallic: 0.0, roughness: 0.95 },
  glass: { color: [0.55, 0.75, 0.9], metallic: 0.1, roughness: 0.15 },
} as const;
export type MaterialName = keyof typeof MATERIALS;

export interface Part {
  positions: number[];
  normals: number[];
  indices: number[];
}

export class ModelBuilder {
  readonly parts = new Map<MaterialName, Part>();

  private part(m: MaterialName): Part {
    let p = this.parts.get(m);
    if (!p) {
      p = { positions: [], normals: [], indices: [] };
      this.parts.set(m, p);
    }
    return p;
  }

  private quad(
    m: MaterialName,
    corners: [number, number, number][],
    n: [number, number, number],
  ): void {
    const p = this.part(m);
    const base = p.positions.length / 3;
    for (const c of corners) {
      p.positions.push(...c);
      p.normals.push(...n);
    }
    p.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Axis-aligned box from its center and size, rotated by `rotY` degrees around the model origin. */
  box(
    m: MaterialName,
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    rotY = 0,
  ): this {
    const [x0, x1, y0, y1, z0, z1] = [
      cx - sx / 2,
      cx + sx / 2,
      cy - sy / 2,
      cy + sy / 2,
      cz - sz / 2,
      cz + sz / 2,
    ];
    const r = rotate(rotY);
    const q = (corners: [number, number, number][], n: [number, number, number]) => {
      this.quad(
        m,
        corners.map((c) => r(c)),
        r(n),
      );
    };
    q(
      [
        [x1, y0, z1],
        [x1, y0, z0],
        [x1, y1, z0],
        [x1, y1, z1],
      ],
      [1, 0, 0],
    );
    q(
      [
        [x0, y0, z0],
        [x0, y0, z1],
        [x0, y1, z1],
        [x0, y1, z0],
      ],
      [-1, 0, 0],
    );
    q(
      [
        [x0, y1, z1],
        [x1, y1, z1],
        [x1, y1, z0],
        [x0, y1, z0],
      ],
      [0, 1, 0],
    );
    q(
      [
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
      ],
      [0, -1, 0],
    );
    q(
      [
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
      [0, 0, 1],
    );
    q(
      [
        [x1, y0, z0],
        [x0, y0, z0],
        [x0, y1, z0],
        [x1, y1, z0],
      ],
      [0, 0, -1],
    );
    return this;
  }

  /** Cylinder along an axis from its center. */
  cylinder(
    m: MaterialName,
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    length: number,
    axis: "x" | "y" | "z" = "y",
    segments = 16,
  ): this {
    const p = this.part(m);
    const map = (a: number, b: number, h: number): [number, number, number] =>
      axis === "y"
        ? [cx + a, cy + h, cz + b]
        : axis === "x"
          ? [cx + h, cy + a, cz + b]
          : [cx + a, cy + b, cz + h];
    const nmap = (a: number, b: number, h: number): [number, number, number] =>
      axis === "y" ? [a, h, b] : axis === "x" ? [h, a, b] : [a, b, h];
    // (a, b, h) → world is a reflection for the y axis (det −1), so its winding is flipped to stay CCW outward.
    const tri = (i0: number, i1: number, i2: number): number[] =>
      axis === "y" ? [i0, i2, i1] : [i0, i1, i2];
    for (let i = 0; i < segments; i++) {
      const t0 = (i / segments) * Math.PI * 2;
      const t1 = ((i + 1) / segments) * Math.PI * 2;
      const [c0, s0, c1, s1] = [Math.cos(t0), Math.sin(t0), Math.cos(t1), Math.sin(t1)];
      const base = p.positions.length / 3;
      const verts: [number, number, number][] = [
        map(radius * c0, radius * s0, -length / 2),
        map(radius * c1, radius * s1, -length / 2),
        map(radius * c1, radius * s1, length / 2),
        map(radius * c0, radius * s0, length / 2),
      ];
      const norms = [nmap(c0, s0, 0), nmap(c1, s1, 0), nmap(c1, s1, 0), nmap(c0, s0, 0)];
      verts.forEach((v, k) => {
        p.positions.push(...v);
        p.normals.push(...(norms[k] ?? [0, 1, 0]));
      });
      p.indices.push(...tri(base, base + 1, base + 2), ...tri(base, base + 2, base + 3));
      for (const [h, sign] of [
        [length / 2, 1],
        [-length / 2, -1],
      ] as const) {
        const cb = p.positions.length / 3;
        for (const v of [
          map(0, 0, h),
          map(radius * c0, radius * s0, h),
          map(radius * c1, radius * s1, h),
        ]) {
          p.positions.push(...v);
          p.normals.push(...nmap(0, 0, sign));
        }
        if (sign > 0) p.indices.push(...tri(cb, cb + 1, cb + 2));
        else p.indices.push(...tri(cb, cb + 2, cb + 1));
      }
    }
    return this;
  }

  triangles(): number {
    let n = 0;
    for (const p of this.parts.values()) n += p.indices.length / 3;
    return n;
  }
}

function rotate(deg: number) {
  const r = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  // Rotation about Y applies to positions and normals alike (orthonormal, no translation).
  return (v: [number, number, number]): [number, number, number] => [
    v[0] * c + v[2] * s,
    v[1],
    -v[0] * s + v[2] * c,
  ];
}
