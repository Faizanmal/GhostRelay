import { expect, test } from "@playwright/test";

const API = `http://127.0.0.1:${process.env["PLAYWRIGHT_API_PORT"] ?? "8100"}`;

test.describe("health endpoints", () => {
  test("web liveness", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ status: "ok", service: "ghostrelay-web" });
  });

  test("api liveness", async ({ request }) => {
    const response = await request.get(`${API}/health`);
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ status: "ok", service: "ghostrelay-api" });
  });

  test("api readiness with no dependencies enabled reports all disabled", async ({ request }) => {
    const response = await request.get(`${API}/ready`);
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { dependencies: { state: string }[] };
    expect(body.dependencies.every((d) => d.state === "disabled")).toBe(true);
  });

  test("web readiness sees the API end to end", async ({ request }) => {
    const response = await request.get("/api/ready");
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { upstream: string };
    expect(body.upstream).toBe("ready");
  });
});

test("command center page renders live status from the readiness endpoint", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "GhostRelay Command Center" })).toBeVisible();
  await expect(page.getByTestId("web-status")).toHaveText("ready");
  await expect(page.getByText("hub-api")).toBeVisible();
});
