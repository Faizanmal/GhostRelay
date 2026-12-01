/**
 * TrustVault offline evidence verifier (/verify). Fixtures are generated at test time on real kernels with test
 * keys (no key material is committed): a clean encrypted bundle, a package with a forged payload, and a bundle
 * whose events include activity by a device removed concurrently.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  Kernel,
  MemoryPersistence,
  defaultRegistry,
  sha256Hex,
  softwareSigner,
  type SignedEvent,
} from "@ghostrelay/kernel/core";
import {
  EvidenceStore,
  MemoryBlobBackend,
  buildEvidencePackage,
  recordCustody,
  sealBundle,
  trustVaultEvents,
} from "@ghostrelay/trustvault";

const WS = "ws-e2e-verify";
const PASS = "e2e bundle passphrase";
const key = (n: number) =>
  softwareSigner(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? n : 3)));
const founder = key(1);
const field = key(2);
const anchors = { [founder.deviceId]: "olu" };

const open = (s: ReturnType<typeof key>, actor: string) =>
  Kernel.open({
    workspaceId: WS,
    persistence: new MemoryPersistence(),
    anchors,
    signer: s,
    actor,
    registry: defaultRegistry().register(...trustVaultEvents(WS)),
  });

async function fixtures(dir: string) {
  const k = await open(founder, "olu");
  const ws = { type: "workspace", id: WS };
  await k.append({ type: "workspace.created", aggregate: ws, payload: { name: "E2E" } });
  await k.append({
    type: "workspace.device.admitted",
    aggregate: ws,
    payload: { device: field.deviceId, actor: "fran", roles: ["field"], label: "fran" },
  });
  const f = await open(field, "fran");
  await f.ingest(k.linearized());
  const store = new EvidenceStore(new MemoryBlobBackend());
  const photo = new TextEncoder().encode("photo: cracked pump housing");
  const { address } = await store.put(photo);
  await f.append({
    type: "incident.declared",
    aggregate: { type: "incident", id: "inc-1" },
    payload: { title: "Cracked pump housing", severity: 3, assetId: null },
  });
  await recordCustody(f, { sha256: address, action: "collected", location: "Bay 3" });
  await k.ingest(f.linearized());
  const select = (e: SignedEvent) => e.header.agg.id === "inc-1" || e.header.agg.id === address;
  const build = () =>
    buildEvidencePackage({
      kernel: k,
      signer: founder,
      actor: "olu",
      anchors,
      subject: { type: "incident", id: "inc-1" },
      select,
      store,
      describe: () => ({ name: "housing.jpg", mime: "image/jpeg" }),
    });
  const cost = { logN: 14, r: 8, p: 1 };
  const clean = await build();
  writeFileSync(
    join(dir, "clean.json"),
    JSON.stringify(
      sealBundle(clean.pkg, clean.files, { kind: "passphrase", passphrase: PASS, cost }),
    ),
  );
  const forged = JSON.parse(JSON.stringify(clean.pkg)) as typeof clean.pkg;
  const ev = forged.events.find((e) => e.header.type === "incident.declared");
  if (ev) (ev.payload as Record<string, unknown>)["title"] = "Nothing happened";
  writeFileSync(join(dir, "forged.json"), JSON.stringify(forged));
  // Partition: the device is removed while it keeps writing; then the histories merge.
  await k.append({
    type: "workspace.device.removed",
    aggregate: ws,
    payload: { device: field.deviceId, reason: "tablet stolen" },
  });
  await f.append({
    type: "incident.note.added",
    aggregate: { type: "incident", id: "inc-1" },
    payload: { noteId: "n1", text: "all clear" },
  });
  await k.ingest(f.linearized());
  const revoked = await build();
  writeFileSync(
    join(dir, "revoked.json"),
    JSON.stringify(
      sealBundle(revoked.pkg, revoked.files, { kind: "passphrase", passphrase: PASS, cost }),
    ),
  );
  expect(sha256Hex(photo)).toBe(address);
}

async function verify(page: Page, file: string, o: { pass?: string; pin?: boolean }) {
  await page.goto("/verify");
  await page.getByTestId("verify-file").setInputFiles(file);
  if (o.pass) await page.getByLabel("Bundle passphrase").fill(o.pass);
  if (o.pin) await page.getByTestId("verify-anchors").fill(`${founder.deviceId}=olu`);
  await page.getByRole("button", { name: "Verify" }).click();
  return page.getByTestId("verify-overall");
}

test.describe("TrustVault evidence verifier", () => {
  const dir = mkdtempSync(join(tmpdir(), "gr-verify-"));
  test.beforeAll(async () => {
    await fixtures(dir);
  });

  test("verifies a clean bundle offline and reports each state", async ({ page, context }) => {
    const remote: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("http://127.0.0.1")) remote.push(r.url());
    });
    const clean = join(dir, "clean.json");

    const overall = await verify(page, clean, { pass: PASS, pin: true });
    await expect(overall).toHaveAttribute("data-state", "valid");
    await expect(page.getByTestId("verify-item")).toContainText("housing.jpg");
    await expect(page.getByTestId("verify-item")).toContainText("valid");

    // Verification itself needs no network: go offline and verify again on the loaded page.
    await context.setOffline(true);
    await page.getByTestId("verify-file").setInputFiles(clean);
    await page.getByLabel("Bundle passphrase").fill(PASS);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByTestId("verify-overall")).toHaveAttribute("data-state", "valid");
    await context.setOffline(false);

    expect(remote).toEqual([]);
  });

  test("reports unknown-trust without pinned anchors, invalid for a forgery, and errors on a wrong passphrase", async ({
    page,
  }) => {
    await expect(await verify(page, join(dir, "clean.json"), { pass: PASS })).toHaveAttribute(
      "data-state",
      "unknown-trust",
    );
    await verify(page, join(dir, "forged.json"), { pin: true });
    await expect(page.getByTestId("verify-overall")).toHaveAttribute("data-state", "invalid");
    await expect(page.locator('[data-testid="verify-event"][data-state="invalid"]')).toContainText(
      "payload digest mismatch",
    );
    await verify(page, join(dir, "clean.json"), { pass: "not the passphrase", pin: true });
    // `p[role=alert]`: Next's route announcer is also role=alert.
    await expect(page.locator("p[role=alert]")).toContainText("cannot be decrypted");
    await expect(page.getByTestId("verify-overall")).toHaveCount(0);
  });

  test("reports revoked-device for activity concurrent with a removal", async ({ page }) => {
    await expect(
      await verify(page, join(dir, "revoked.json"), { pass: PASS, pin: true }),
    ).toHaveAttribute("data-state", "revoked-device");
    await expect(
      page.locator('[data-testid="verify-event"][data-state="revoked-device"]'),
    ).toContainText("incident.note.added");
    await expect(
      page.locator('[data-testid="verify-event"][data-state="valid"]').first(),
    ).toBeVisible();
  });
});
