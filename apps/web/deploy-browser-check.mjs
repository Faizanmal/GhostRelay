// Browser check of a deployed site: Blackout Labs runs to a PASS report and the nonce CSP produces no violations.
//   cd apps/web && node deploy-browser-check.mjs https://ghostrelay.example.com
//   INSECURE=1 node deploy-browser-check.mjs https://localhost:8443
/* eslint-disable no-console -- command-line script */
import { chromium } from "@playwright/test";

const base = (process.argv[2] ?? "").replace(/\/$/, "");
if (!base) {
  console.error("usage: deploy-browser-check.mjs <https://host[:port]>");
  process.exit(2);
}
const browser = await chromium.launch();
const context = await browser.newContext({ ignoreHTTPSErrors: process.env.INSECURE === "1" });
const page = await context.newPage();
const violations = [];
const consoleErrors = [];
await page.exposeFunction("reportCsp", (v) => violations.push(v));
await page.addInitScript(() => {
  document.addEventListener("securitypolicyviolation", (e) =>
    globalThis.reportCsp(`${location.pathname} ${e.violatedDirective} ${e.blockedURI}`),
  );
});
page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 160)));

let failed = false;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  (${detail})`}`);
  failed ||= !ok;
};

const home = await page.goto(`${base}/`, { waitUntil: "networkidle" });
const csp = home?.headers()["content-security-policy"] ?? "";
check(
  "home page: nonce CSP with strict-dynamic",
  /'nonce-[^']+' 'strict-dynamic'/.test(csp),
  csp.slice(0, 80),
);
const homeText = await page
  .waitForFunction(
    () => /hub-api\s*(up|degraded|down)/.exec(document.body.innerText)?.[0] ?? null,
    null,
    { timeout: 15_000 },
  )
  .then(
    (h) => h.jsonValue(),
    () => "",
  );
check(
  "home page: hub-api status is up",
  /hub-api\s*up/.test(homeText),
  homeText.replace(/\s+/g, " "),
);

await page.goto(`${base}/lab`, { waitUntil: "networkidle" });
await page.getByRole("radio", { name: /Site Partition and Heal/ }).check();
await page.getByRole("button", { name: "Start experiment" }).click();
await page.getByTestId("lab-state").waitFor({ timeout: 30_000 });
const result = await page
  .getByTestId("lab-result")
  .waitFor({ timeout: 90_000 })
  .then(
    () => page.getByTestId("lab-result").innerText(),
    () => "timeout",
  );
check("Blackout Labs: report is PASS", result.includes("PASS"), result);

for (const path of ["/field", "/twin", "/flows", "/mind", "/verify", "/login", "/signup"]) {
  const r = await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  check(
    `page ${path} renders (200, one h1)`,
    r?.status() === 200 && (await page.locator("h1").count()) === 1,
  );
}
check(
  "no CSP violations in the browser",
  violations.length === 0,
  violations.slice(0, 3).join(" | "),
);
check("no uncaught page errors", consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));
await browser.close();
console.log("RESULT:", failed ? "FAIL" : "PASS");
process.exit(failed ? 1 : 0);
