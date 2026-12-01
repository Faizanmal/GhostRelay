import { expect, test, type Page, type Route } from "@playwright/test";
import { section } from "./field-helpers";
import { createTwin, noInternet } from "./twin-helpers";

/**
 * FlowEngine journeys on a local-first workspace with no internet path.
 *
 * The equipment anomaly journey is integrated end to end: a SIMULATED TwinForge fault raises critical alerts
 * (signed ledger events), the published template starts from them, creates an inspection task and an incident
 * through FieldOps while the browser is offline, waits for a human approval, durably queues the cloud AI step
 * until connectivity returns, then completes. The AI endpoint is a TEST DOUBLE (a Playwright route on a
 * `.invalid` host); no model is called. Nothing here touches real equipment.
 */

const AI_ORIGIN = "https://ai.flowtest.invalid";

interface AiCall {
  idempotencyKey: string;
  prompt: string;
}

async function aiTestDouble(page: Page, calls: AiCall[]): Promise<void> {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, accept, authorization, idempotency-key",
    "access-control-allow-methods": "POST, OPTIONS",
  };
  // Page routes take precedence over the context route that aborts every non-loopback host.
  await page.route(`${AI_ORIGIN}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const body = req.postDataJSON() as { messages?: { role: string; content: string }[] };
    calls.push({
      idempotencyKey: (await req.headerValue("idempotency-key")) ?? "",
      prompt: body.messages?.find((m) => m.role === "user")?.content ?? "",
    });
    return route.fulfill({
      status: 200,
      headers: { ...cors, "content-type": "application/json" },
      body: JSON.stringify({
        choices: [
          { message: { content: "TEST DOUBLE: check bearing temperature and belt tension." } },
        ],
      }),
    });
  });
}

async function flowTab(page: Page, id: string): Promise<void> {
  await page.getByTestId(`ftab-${id}`).click();
}

test("FlowEngine: equipment anomaly from a simulated twin alert to a completed run, offline and back", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await noInternet(page);
  const aiCalls: AiCall[] = [];
  await aiTestDouble(page, aiCalls);

  const ws = await test.step("workspace with the demo twin", () => createTwin(page, "Anomaly DC"));

  await test.step("template: validate, classify, test run, publish, enable", async () => {
    await page.goto(`/flows/${ws}`);
    await expect(page.getByTestId("flows-ws-name")).toHaveText("Anomaly DC");
    await page.getByTestId("template-equipment-anomaly").click();
    await expect(page.getByTestId("workflow-name")).toHaveValue("Equipment anomaly response");
    await expect(page.getByText("valid", { exact: true })).toBeVisible();
    // Locality classification is shown on every node.
    await expect(page.getByTestId("flow-node-Create inspection task")).toContainText("offline");
    await expect(page.getByTestId("flow-node-AI investigation")).toContainText("cloud");

    await flowTab(page, "test");
    await page.getByTestId("run-test").click();
    const result = page.getByTestId("test-result");
    await expect(result).toContainText("TEST");
    await expect(result).toContainText("completed");
    await expect(result).toContainText("TEST RUN: no model was called.");
    expect(aiCalls).toHaveLength(0);

    await page.getByTestId("publish").click();
    await expect(page.getByRole("status")).toContainText("Published version 1");
    // The first publication enables the definition (projector rule); the toggle offers to disable it.
    await expect(page.getByRole("button", { name: "Disable", exact: true })).toBeVisible();
    await expect(page.getByTestId("workflow-list")).toContainText("v1");
    await expect(page.getByTestId("workflow-list")).not.toContainText("off");
    await flowTab(page, "versions");
    await expect(page.getByTestId("version-list")).toContainText("v1");
    await expect(page.getByTestId("version-list")).toContainText("valid");

    // Device AI endpoint for cloud-located AI nodes: the test double.
    await flowTab(page, "settings");
    const s = page.getByTestId("flow-settings");
    await s.getByPlaceholder("http://127.0.0.1:11434/v1").fill(`${AI_ORIGIN}/v1`);
    await s.getByPlaceholder("model").fill("test-double");
    await s.locator("select").selectOption("cloud");
    await s.getByRole("button", { name: "Save AI endpoint" }).click();
  });

  await test.step("a simulated recoverable failure raises critical alerts in the twin", async () => {
    await page.goto(`/twin/${ws}`);
    await page.getByTestId("tab-scenarios").click();
    await page.getByTestId("scenario-type").selectOption("recoverable_failure");
    await page.getByTestId("scenario-target").selectOption("mcc-a");
    await page.getByTestId("sim-speed").selectOption("60");
    await page.getByTestId("scenario-run").click();
    await page.getByTestId("tab-alerts").click();
    await expect(page.getByTestId("alert-list")).toContainText("crit", { timeout: 240_000 });
    await page.getByTestId("sim-speed").selectOption("1");
  });

  await test.step("the workflow starts from the alert; local steps run with the network offline", async () => {
    await page.goto(`/flows/${ws}`);
    await expect(page.getByTestId("workflow-list")).toContainText("Equipment anomaly response");
    await page.context().setOffline(true);
    expect(await page.evaluate(() => navigator.onLine)).toBe(false);
    await flowTab(page, "runs");
    await expect(page.getByTestId("instance-list")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("instance-list").getByRole("button").first().click();
    const detail = page.getByTestId("instance-detail");
    await expect(detail.getByTestId("step-inspect")).toHaveAttribute("data-state", "completed");
    await expect(detail.getByTestId("step-record")).toHaveAttribute("data-state", "completed");
    const approval = detail.getByTestId("approval-request");
    await expect(approval).toBeVisible();
    // The approval binds the exact AI inputs it previews.
    await expect(approval).toContainText("Equipment alert");
  });

  await test.step("human approval; the cloud AI step is durably queued while offline", async () => {
    const detail = page.getByTestId("instance-detail");
    await detail.getByTestId("approve").click();
    const ai = detail.getByTestId("step-investigate");
    await expect(ai).toHaveAttribute("data-state", "deferred", { timeout: 30_000 });
    await expect(ai).toContainText("cloud unavailable");
    await expect(page.getByTestId("connectivity")).toContainText("unavailable");
    await page.waitForTimeout(4000);
    await expect(ai).toHaveAttribute("data-state", "deferred");
    expect(aiCalls, "no AI call while offline").toHaveLength(0);
  });

  await test.step("connectivity returns: the queued step runs once and the run completes", async () => {
    await page.context().setOffline(false);
    const detail = page.getByTestId("instance-detail");
    await expect(detail.getByTestId("step-investigate")).toHaveAttribute(
      "data-state",
      "completed",
      {
        timeout: 60_000,
      },
    );
    await expect(detail.getByTestId("step-report")).toHaveAttribute("data-state", "completed");
    await expect(detail).toContainText("completed");
    expect(aiCalls).toHaveLength(1);
    expect(aiCalls[0]?.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    // The step inspector shows the advisory output and the signed step history.
    await detail.getByTestId("step-investigate").getByRole("button").first().click();
    await expect(detail.getByTestId("step-investigate")).toContainText("TEST DOUBLE");
    // Durable history: deferred while offline, then one started/completed pair.
    const history = detail.getByTestId("step-investigate");
    await expect(history).toContainText("step.deferred");
    await expect(history).toContainText("cloud-unavailable");
    await expect(history).toContainText("step.started #1");
    await expect(history).not.toContainText("step.started #2");
    await flowTab(page, "settings");
    await expect(page.getByTestId("notifications")).toContainText("AI investigation ready");
  });

  await test.step("restart: resuming from the ledger repeats no effect", async () => {
    await page.reload();
    await expect(page.getByTestId("workflow-list")).toContainText("Equipment anomaly response");
    await page.waitForTimeout(5000);
    expect(aiCalls, "no duplicate AI call after restart").toHaveLength(1);
  });

  await test.step("FieldOps holds exactly the records the workflow created", async () => {
    await page.goto(`/field/${ws}`);
    await section(page, "Tasks");
    await expect(page.getByText(/Inspect .+ after alert/).first()).toBeVisible();
    await section(page, "Incidents");
    await expect(page.getByText(/Anomaly on /).first()).toBeVisible();
  });

  expect(pageErrors).toEqual([]);
});

test("FlowEngine: a permanent AI error goes to the dead-letter queue and a human retry completes the run", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await noInternet(page);

  // TEST DOUBLE AI endpoint: rejects the request (HTTP 400, a permanent error) until the test flips it.
  let accept = false;
  const keys: string[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, accept, authorization, idempotency-key",
    "access-control-allow-methods": "POST, OPTIONS",
  };
  await page.route(`${AI_ORIGIN}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    keys.push((await req.headerValue("idempotency-key")) ?? "");
    return accept
      ? route.fulfill({
          status: 200,
          headers: { ...cors, "content-type": "application/json" },
          body: JSON.stringify({
            choices: [{ message: { content: "TEST DOUBLE: retry accepted." } }],
          }),
        })
      : route.fulfill({ status: 400, headers: cors, body: "model not found (test double)" });
  });

  const ws = await createTwin(page, "Dead letter DC");
  await page.goto(`/flows/${ws}`);
  await page.getByTestId("template-equipment-anomaly").click();
  await page.getByTestId("publish").click();
  await expect(page.getByRole("status")).toContainText("Published version 1");
  await flowTab(page, "settings");
  const s = page.getByTestId("flow-settings");
  await s.getByPlaceholder("http://127.0.0.1:11434/v1").fill(`${AI_ORIGIN}/v1`);
  await s.getByPlaceholder("model").fill("test-double");
  await s.locator("select").selectOption("cloud");
  await s.getByRole("button", { name: "Save AI endpoint" }).click();

  // SIMULATED fault in the twin raises the critical alert that starts the workflow.
  await page.goto(`/twin/${ws}`);
  await page.getByTestId("tab-scenarios").click();
  await page.getByTestId("scenario-type").selectOption("recoverable_failure");
  await page.getByTestId("scenario-target").selectOption("mcc-a");
  await page.getByTestId("sim-speed").selectOption("60");
  await page.getByTestId("scenario-run").click();
  await page.getByTestId("tab-alerts").click();
  await expect(page.getByTestId("alert-list")).toContainText("crit", { timeout: 240_000 });
  await page.getByTestId("sim-speed").selectOption("1");

  await page.goto(`/flows/${ws}`);
  await flowTab(page, "runs");
  await expect(page.getByTestId("instance-list")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("instance-list").getByRole("button").first().click();
  const detail = page.getByTestId("instance-detail");
  await detail.getByTestId("approve").click();

  // Permanent error: no automatic retry; the step waits in the dead-letter queue for a human.
  const ai = detail.getByTestId("step-investigate");
  await expect(ai).toHaveAttribute("data-state", "dead", { timeout: 60_000 });
  const panel = ai.getByTestId("dead-letter");
  await expect(panel).toContainText("HTTP 400");
  await page.waitForTimeout(3000);
  expect(keys, "a permanent error is not retried automatically").toHaveLength(1);

  // Human retry with the service fixed: a new key generation, one more call, the run completes.
  accept = true;
  await panel.getByTestId("dl-retry").click();
  await expect(ai).toHaveAttribute("data-state", "completed", { timeout: 60_000 });
  await expect(detail.getByTestId("step-report")).toHaveAttribute("data-state", "completed");
  expect(keys).toHaveLength(2);
  expect(keys[1]).not.toBe(keys[0]);
  await ai.getByRole("button").first().click();
  await expect(ai).toContainText("step.deadlettered");
  await expect(ai).toContainText("TEST DOUBLE: retry accepted.");

  expect(pageErrors).toEqual([]);
});

test("FlowEngine: the editor validates live and refuses to publish unsafe graphs", async ({
  page,
}) => {
  await noInternet(page);
  const ws = await createTwin(page, "Editor DC");
  await page.goto(`/flows/${ws}`);
  await page.getByRole("button", { name: "New workflow" }).click();
  await page.getByTestId("workflow-name").fill("Unsafe webhook");
  await page.getByTestId("add-http").click();
  const http = page.locator('[data-testid^="flow-node-HTTP"]');
  await expect(http).toBeVisible();

  // Disconnected: reported as unreachable; publish disabled.
  await expect(page.getByText(/^\d+ errors$/)).toBeVisible();
  await expect(page.getByTestId("publish")).toBeDisabled();
  await flowTab(page, "validation");
  const list = page.getByTestId("validation-list");
  await expect(list).toContainText(/not reachable/i);
  await expect(list).toContainText(/allowed origins/i);

  // Connect trigger → HTTP by dragging between React Flow handles. Now reachable, the request has no approval
  // on its path, so approval dominance (R2.2) refuses it.
  await page
    .locator('[data-testid="flow-node-Start"] .react-flow__handle.source')
    .dragTo(http.locator(".react-flow__handle.target"));
  await expect(list).not.toContainText(/not reachable/i);
  await expect(list).toContainText(/approval/i);
  await expect(page.getByTestId("publish")).toBeDisabled();

  // Removing the node clears the HTTP errors.
  await http.click();
  await expect(page.getByTestId("node-config")).toContainText("HTTP");
  await page.getByRole("button", { name: "Delete node" }).click();
  await expect(page.getByText("valid", { exact: true })).toBeVisible();
});
