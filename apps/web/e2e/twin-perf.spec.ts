import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createTwin, noInternet } from "./twin-helpers";

/**
 * Rendering and telemetry-update performance probe. It records what it measured, on which machine, and writes the
 * raw numbers to docs/test-reports. Headless Chromium here uses a software GL renderer (SwiftShader) unless a GPU
 * is exposed, so frame times describe a floor, not a target device. No pass/fail threshold is asserted on speed;
 * only structural limits (draw calls, instancing) that do not depend on the machine.
 */
interface PhaseStats {
  phase: string;
  seconds: number;
  frames: number;
  fps: number;
  frameMsP50: number;
  frameMsP95: number;
  frameMsMax: number;
  drawCalls: number;
  /** renderer.info triangles of one frame (after frustum culling). */
  triangles: number;
  /** Triangles, instances and meshes in the visible scene graph (before culling). */
  sceneTriangles: number;
  sceneInstances: number;
  sceneMeshes: number;
  geometries: number;
  textures: number;
  simTicks: number;
  simLoopMaxMs: number;
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0) : 0;
};

test("TwinForge performance: frames, draw calls and telemetry loop on the demo warehouse", async ({
  page,
}) => {
  test.setTimeout(900_000);
  await noInternet(page);
  const ws = await createTwin(page, "Perf DC");
  await page.goto(`/twin/${ws}?perf`);
  await expect(page.getByTestId("twin-viewport")).toHaveAttribute("data-mode", "3d", {
    timeout: 120_000,
  });
  await page.getByTestId("sim-speed").selectOption("20");
  await expect
    .poll(() => page.evaluate(() => window.__twinPerf?.frames ?? 0), { timeout: 120_000 })
    .toBeGreaterThan(30);

  const gl = await page.evaluate(() => {
    const c = document.createElement("canvas");
    const g = c.getContext("webgl2") ?? c.getContext("webgl");
    const ext = g?.getExtension("WEBGL_debug_renderer_info");
    return g && ext
      ? {
          vendor: String(g.getParameter(ext.UNMASKED_VENDOR_WEBGL)),
          renderer: String(g.getParameter(ext.UNMASKED_RENDERER_WEBGL)),
        }
      : { vendor: "unknown", renderer: "unknown" };
  });

  const box = (await page.getByTestId("twin-viewport").boundingBox()) ?? {
    x: 0,
    y: 0,
    width: 800,
    height: 500,
  };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  async function phase(
    name: string,
    seconds: number,
    act: () => Promise<void>,
  ): Promise<PhaseStats> {
    await page.evaluate(() => {
      delete window.__twinPerf;
    });
    const before = await page.evaluate(() => window.__twinRuntimePerf?.());
    const t0 = Date.now();
    await act();
    const rest = seconds * 1000 - (Date.now() - t0);
    if (rest > 0) await page.waitForTimeout(rest);
    const r = await page.evaluate(() => ({
      perf: window.__twinPerf ?? null,
      rt: window.__twinRuntimePerf?.() ?? null,
    }));
    const deltas = r.perf?.deltas ?? [];
    const elapsed = (Date.now() - t0) / 1000;
    return {
      phase: name,
      seconds: Number(elapsed.toFixed(1)),
      frames: r.perf?.frames ?? 0,
      fps: Number(((r.perf?.frames ?? 0) / elapsed).toFixed(1)),
      frameMsP50: Number(pct(deltas, 50).toFixed(1)),
      frameMsP95: Number(pct(deltas, 95).toFixed(1)),
      frameMsMax: Number(Math.max(0, ...deltas).toFixed(1)),
      drawCalls: r.perf?.calls ?? 0,
      triangles: r.perf?.triangles ?? 0,
      sceneTriangles: r.perf?.scene?.triangles ?? 0,
      sceneInstances: r.perf?.scene?.instances ?? 0,
      sceneMeshes: r.perf?.scene?.meshes ?? 0,
      geometries: r.perf?.geometries ?? 0,
      textures: r.perf?.textures ?? 0,
      simTicks: (r.rt?.ticks ?? 0) - (before?.ticks ?? 0),
      simLoopMaxMs: Number((r.rt?.maxLoopMs ?? 0).toFixed(1)),
    };
  }

  const results: PhaseStats[] = [];
  results.push(await phase("idle with live telemetry (20x)", 8, async () => undefined));
  await page
    .getByTestId("twin-viewport")
    // Dated by the run (UTC) so a re-run never overwrites earlier evidence.
    .screenshot({
      path: `../../docs/test-reports/${new Date().toISOString().slice(0, 10)}-twinforge-perf-view.png`,
    });
  results.push(
    await phase("orbit drag", 8, async () => {
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 0; i < 80; i++) {
        await page.mouse.move(cx + Math.sin(i / 8) * 160, cy + Math.cos(i / 10) * 60);
        await page.waitForTimeout(40);
      }
      await page.mouse.up();
    }),
  );
  results.push(
    await phase("zoom wheel", 6, async () => {
      await page.mouse.move(cx, cy);
      for (let i = 0; i < 20; i++) {
        await page.mouse.wheel(0, i < 10 ? -240 : 240);
        await page.waitForTimeout(80);
      }
    }),
  );
  await page.getByTestId("layer-heatmap").check();
  results.push(await phase("heatmap on, live telemetry (20x)", 8, async () => undefined));

  const hardware = {
    cpu: cpus()[0]?.model ?? "unknown",
    logicalCores: cpus().length,
    ramGiB: Number((totalmem() / 2 ** 30).toFixed(1)),
    os: `${platform()} ${release()}`,
    browser: "Playwright Chromium (headless)",
    gl,
  };
  const dataset = await page.evaluate(() => ({
    viewport: { w: window.innerWidth, h: window.innerHeight },
  }));
  const report = {
    date: new Date().toISOString(),
    command: "pnpm --filter @ghostrelay/web e2e:twin --grep performance",
    dataset: { entities: "demo warehouse (see docs/assets), 26 models, instanced", ...dataset },
    simulated: true,
    hardware,
    results,
  };
  const dir = join(process.cwd(), "..", "..", "docs", "test-reports");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${new Date().toISOString().slice(0, 10)}-twinforge-perf.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(JSON.stringify(report, null, 2));

  for (const r of results) {
    expect(r.frames, `${r.phase}: frames rendered`).toBeGreaterThan(0);
    // Instancing keeps the scene to a few dozen draw calls regardless of entity count.
    expect(r.drawCalls, `${r.phase}: draw calls`).toBeLessThan(300);
  }
  expect(results[0]?.simTicks ?? 0, "telemetry ticks advanced while idle").toBeGreaterThan(0);
  // Every demo entity is instanced: the scene must hold more than 100 instances and more triangles than one copy
  // of the 5,548-triangle kit. (renderer.info.triangles is reported as measured; it depends on culling.)
  expect(results[0]?.sceneInstances ?? 0, "instanced entities in the scene").toBeGreaterThan(100);
  expect(results[0]?.sceneTriangles ?? 0, "scene triangles").toBeGreaterThan(5548);
});
