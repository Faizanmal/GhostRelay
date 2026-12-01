/**
 * GhostMind browser journey: equipment incident investigation and recovery plan on a local-first workspace.
 * Telemetry is SIMULATED (TwinForge degradation scenario). The "Ollama" model is a TEST DOUBLE served by a
 * Playwright route on 127.0.0.1:11434; no real model is called. Every non-loopback host is blocked.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { section } from "./field-helpers";
import { createTwin, noInternet } from "./twin-helpers";

const MODEL = "http://127.0.0.1:11434";

interface ModelCall {
  agent: string;
  user: string;
}

/** Answers like a cooperative model, using only refs present in the prompt (plus one invented ref to be rejected). */
async function modelTestDouble(page: Page, calls: ModelCall[]): Promise<void> {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-allow-methods": "POST, OPTIONS",
  };
  await page.route(`${MODEL}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = req.postDataJSON() as { messages: { role: string; content: string }[] };
    const system = body.messages.find((m) => m.role === "system")?.content ?? "";
    const user = body.messages.find((m) => m.role === "user")?.content ?? "";
    const agent = (/Role: (\w+)/.exec(system)?.[1] ?? "?").toLowerCase();
    calls.push({ agent, user });
    const refs = [...user.matchAll(/ref="([^"]+)"/g)].map((m) => m[1] ?? "");
    const tel =
      refs.find((r) => r.startsWith("telemetry:") && r.includes("vibration")) ??
      refs.find((r) => r.startsWith("telemetry:")) ??
      "";
    const asset =
      refs.find((r) => r === "asset:asset-dr-01") ?? refs.find((r) => r.startsWith("asset:")) ?? "";
    const alert = refs.find((r) => r.startsWith("alert:"));
    let content: unknown = {};
    if (agent === "investigator")
      content = {
        timeline: alert
          ? [{ at: null, text: "Vibration alert raised on the drive.", refs: [alert] }]
          : [],
        claims: [
          {
            kind: "observation",
            statement: "Drive vibration has been rising during the window (SIMULATED telemetry).",
            refs: [tel],
          },
          {
            kind: "hypothesis",
            statement: "Bearing wear is the likely cause.",
            refs: [tel, asset],
            confidence: "medium",
          },
          {
            kind: "observation",
            statement: "The drive failed last month.",
            refs: ["incident:inc-invented"],
          },
        ],
      };
    else if (agent === "strategist")
      content = {
        plan: [
          { text: "Reduce conveyor speed on the affected line.", refs: [asset] },
          { text: "Inspect the drive bearings before the critical threshold.", refs: [tel] },
        ],
        claims: [
          {
            kind: "recommendation",
            statement: "Plan a bearing inspection this shift.",
            refs: [tel],
          },
        ],
      };
    else if (agent === "coordinator")
      content = {
        proposals: [
          {
            action: {
              kind: "create_work_order",
              assetId: asset.slice("asset:".length),
              title: "Inspect DR-01 bearings",
              description: "Vibration trending up (SIMULATED). Inspect bearings and lubrication.",
              priority: "high",
            },
            rationale: "Vibration trend toward the critical threshold.",
            refs: [asset, tel],
          },
        ],
      };
    return route.fulfill({
      status: 200,
      headers: { ...cors, "content-type": "application/json" },
      body: JSON.stringify({
        model: "test-double",
        choices: [{ message: { content: JSON.stringify(content) } }],
        usage: { prompt_tokens: Math.ceil(user.length / 4), completion_tokens: 60 },
      }),
    });
  });
}

async function startRun(page: Page): Promise<void> {
  await page.getByTestId("mind-asset").selectOption("asset-dr-01");
  await page.getByTestId("mind-start").click();
}

test("GhostMind: equipment incident investigation, degraded and model-assisted, with human approval", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await noInternet(page);
  const calls: ModelCall[] = [];
  await modelTestDouble(page, calls);

  const ws = await test.step("workspace with the demo twin", () => createTwin(page, "Bearing DC"));

  await test.step("a SIMULATED bearing-wear fault on drive DR-01 raises alerts", async () => {
    await page.getByTestId("tab-scenarios").click();
    await page.getByTestId("scenario-type").selectOption("degradation");
    await page.getByTestId("scenario-target").selectOption("dr-01");
    await page.getByTestId("sim-speed").selectOption("60");
    await page.getByTestId("scenario-run").click();
    await page.getByTestId("tab-alerts").click();
    await expect(page.getByTestId("alert-list")).toContainText(/warn|crit/, { timeout: 300_000 });
    await page.getByTestId("sim-speed").selectOption("1");
  });

  await test.step("enable GhostMind: a separate agent key admitted with the agent role only", async () => {
    await page.goto(`/mind/${ws}`);
    await expect(page.getByTestId("mind-ws-name")).toHaveText("Bearing DC");
    await page.getByTestId("mind-enable").click();
    await expect(page.getByTestId("mind-status")).toContainText("GhostMind agent admitted");
    await expect(page.getByTestId("mind-status")).toContainText("roles [agent]");
    await expect(page.getByTestId("mind-status")).toContainText("DEGRADED: no inference");
  });

  await test.step("without a model: deterministic agents run, model agents degrade, a rule-based proposal is offered", async () => {
    await startRun(page);
    const run = page.getByTestId("mind-run");
    await expect(run).toHaveAttribute("data-status", "awaiting-approval", { timeout: 120_000 });
    await expect(page.getByTestId("graph-node-investigator")).toHaveAttribute(
      "data-status",
      "degraded",
    );
    await expect(page.getByTestId("graph-node-sentinel")).toHaveAttribute("data-status", "ok");
    await expect(run).toContainText("DEGRADED: some agents had no usable model");
    await expect(page.getByTestId("mind-proposal").first()).toContainText("rule-based");
    await page.getByTestId("mind-reject").first().click();
    await expect(page.getByTestId("mind-outcome")).toContainText(
      "completed, 0 approved, 1 rejected",
      { timeout: 60_000 },
    );
    expect(calls).toHaveLength(0);
  });

  await test.step("configure a local model (Ollama URL, served by the test double)", async () => {
    await page.getByTestId("mind-settings-tab").click();
    await page.getByTestId("add-provider-ollama").click();
    await page.getByTestId("provider-model").fill("test-double");
    await page.getByTestId("save-providers").click();
    await page.getByRole("button", { name: "Runs" }).click();
    await expect(page.getByTestId("mind-status")).toContainText("ollama-1 (local)");
  });

  await test.step("model-assisted run: graph, tool calls, cited findings, rejected hallucination, tokens and latency", async () => {
    await startRun(page);
    const run = page.getByTestId("mind-run");
    await expect(run).toHaveAttribute("data-status", "awaiting-approval", { timeout: 120_000 });
    for (const n of [
      "sentinel",
      "archivist",
      "investigator",
      "forecaster",
      "strategist",
      "coordinator",
      "guardian",
    ])
      await expect(page.getByTestId(`graph-node-${n}`)).toHaveAttribute("data-status", "ok");
    expect(calls.map((c) => c.agent)).toEqual(["investigator", "strategist", "coordinator"]);
    await expect(page.getByTestId("mind-step")).toHaveCount(7);
    await expect(
      page.locator('[data-testid="mind-tool"][data-allowed="true"]').first(),
    ).toBeVisible();
    await expect(page.getByTestId("findings-observation")).toContainText("SIMULATED");
    await expect(page.getByTestId("findings-hypothesis")).toContainText("medium confidence");
    await expect(page.getByTestId("findings-recommendation")).toContainText("bearing inspection");
    await expect(page.getByTestId("mind-rejected")).toContainText(
      "unknown reference(s): incident:inc-invented",
    );
    await expect(page.getByTestId("mind-usage")).toContainText("3 model calls");
    await expect(page.getByTestId("mind-plan")).toContainText("Inspect the drive bearings");
    // Every reference opens the record it cites.
    await page.getByTestId("findings-hypothesis").getByTestId("ref-chip").first().click();
    await expect(page.getByTestId("source-panel")).toContainText("SIMULATED");
    // Prompts carried retrieved data inside tagged blocks.
    expect(calls[0]?.user).toContain('<<<DATA ref="asset:asset-dr-01"');
  });

  await test.step("a person approves; the work order is created in FieldOps with their key; the run finishes", async () => {
    const proposal = page.getByTestId("mind-proposal").first();
    await expect(proposal).toHaveAttribute("data-verdict", "allow");
    await expect(proposal).toContainText("Inspect DR-01 bearings");
    await page.getByTestId("mind-approve").click();
    await expect(page.getByTestId("mind-execution").first()).toHaveAttribute(
      "data-outcome",
      "done",
    );
    await expect(page.getByTestId("mind-execution").first()).toContainText("workorder:wo-");
    await expect(page.getByTestId("mind-outcome")).toContainText(
      "completed, 1 approved, 0 rejected",
      { timeout: 60_000 },
    );
    await page.goto(`/field/${ws}`);
    await section(page, "Work orders");
    await expect(page.getByText("Inspect DR-01 bearings").first()).toBeVisible({ timeout: 60_000 });
  });

  expect(pageErrors).toEqual([]);
});
