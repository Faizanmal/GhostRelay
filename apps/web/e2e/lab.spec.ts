import { expect, test } from "@playwright/test";

/**
 * Blackout Labs in the browser: a partition experiment on three lab nodes (real kernels, keys and RelayNet
 * sessions; SIMULATED in-memory network) runs to a PASS report, and abort removes faults. Also checks that
 * the nonce CSP is served and that no CSP violation happens during the run (WebAssembly, crypto, sync).
 */
test("Blackout Labs: partition experiment converges and reports PASS; abort works", async ({
  page,
}) => {
  const violations: string[] = [];
  await page.exposeFunction("reportCsp", (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (globalThis as unknown as { reportCsp: (v: string) => void }).reportCsp(
        `${e.violatedDirective} ${e.blockedURI}`,
      );
    });
  });
  const response = await page.goto("/lab");
  expect(response?.headers()["content-security-policy"]).toMatch(/'nonce-[^']+' 'strict-dynamic'/);
  await expect(page.getByRole("heading", { name: "Run an outage experiment" })).toBeVisible();
  await expect(page.getByText("SIMULATED", { exact: true }).first()).toBeVisible();
  // Scenarios the lab cannot apply are shown as such and cannot be selected.
  await expect(page.getByRole("radio", { name: /Clock Skew/ })).toBeDisabled();

  await page.getByRole("radio", { name: /Site Partition and Heal/ }).check();
  await page.getByRole("button", { name: "Start experiment" }).click();
  await expect(page.getByTestId("lab-state")).toContainText("nodes diverged", { timeout: 20_000 });
  await expect(page.getByTestId("lab-result")).toHaveText("3. Report: PASS", { timeout: 60_000 });
  await expect(page.getByTestId("lab-state")).toContainText("nodes agree");
  await expect(page.getByTestId("lab-link-stats")).not.toContainText("blocked by partition 0 ");
  await expect(page.getByRole("list", { name: "Run log" })).toContainText(
    "events written during the faults are on every node",
  );

  // Abort mid-run.
  await page.getByRole("button", { name: "Start experiment" }).click();
  await expect(page.getByRole("list", { name: "Run log" })).toContainText("round 1/5", {
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Abort and remove faults" }).click();
  await expect(page.getByRole("list", { name: "Run log" })).toContainText("aborted by operator", {
    timeout: 20_000,
  });
  await expect(page.getByTestId("lab-result")).toHaveText("3. Report: FAIL");
  expect(violations).toEqual([]);
});
