import { describe, expect, it } from "vitest";
import { footprint, heatRGBA, idwGrid, ramp } from "./layout";

describe("heatmap interpolation", () => {
  it("returns sensor values at sensor positions and stays within the sensor range", () => {
    const points = [
      { x: -30_000, z: 0, v: 20_000 },
      { x: 30_000, z: 0, v: 36_000 },
    ];
    const grid = idwGrid(points, 80, 50);
    expect(grid).not.toBeNull();
    const g = grid as Float64Array;
    // Cell centered nearest each sensor.
    const cell = (x: number, z: number) =>
      g[Math.floor(((z + 25_000) / 50_000) * 50) * 80 + Math.floor(((x + 40_000) / 80_000) * 80)];
    expect(cell(-30_000, 0)).toBe(20_000);
    expect(cell(30_000, 0)).toBe(36_000);
    for (const v of g) {
      expect(v).toBeGreaterThanOrEqual(20_000);
      expect(v).toBeLessThanOrEqual(36_000);
    }
    expect(idwGrid([], 4, 4)).toBeNull();
  });

  it("maps values to an RGBA ramp", () => {
    expect(ramp(0)).toEqual([37, 99, 235]);
    expect(ramp(1)).toEqual([239, 68, 68]);
    expect(ramp(-5)).toEqual(ramp(0));
    const rgba = heatRGBA(new Float64Array([15_000, 40_000]), "temperature", 100);
    expect([...rgba]).toEqual([37, 99, 235, 100, 239, 68, 68, 100]);
  });
});

describe("footprint", () => {
  const models = new Map([
    [
      "rack",
      {
        key: "rack",
        triangles: 1,
        bounds: {
          min: [-4, 0, -0.5] as [number, number, number],
          max: [4, 6, 0.5] as [number, number, number],
        },
      },
    ],
  ]);
  it("uses zone props and swaps width and depth for 90° rotations", () => {
    expect(
      footprint(
        {
          kind: "zone",
          model: "zone",
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          props: { width: 2000, depth: 1000 },
        },
        models,
      ),
    ).toEqual({ x: -1000, z: -500, w: 2000, d: 1000 });
    expect(
      footprint(
        { kind: "rack", model: "rack", position: { x: 0, y: 0, z: 0 }, rotationDeg: 90, props: {} },
        models,
      ),
    ).toEqual({ x: -500, z: -4000, w: 1000, d: 8000 });
    expect(
      footprint(
        {
          kind: "rack",
          model: "rack",
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 180,
          props: {},
        },
        models,
      ),
    ).toEqual({ x: -4000, z: -500, w: 8000, d: 1000 });
  });
});
