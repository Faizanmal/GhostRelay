import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Identity journeys against the real hub API (PostgreSQL via PGlite locally, see services/api/scripts/e2e_server.py)
 * through the same-origin /hub proxy. Every test creates its own users and workspaces.
 */
const PASSWORD = "correct horse battery staple";

function unique(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function signup(page: Page, email: string, name: string, next?: string): Promise<void> {
  await page.goto(next ? `/signup?next=${encodeURIComponent(next)}` : "/signup");
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create your account" }).click();
}

async function createWorkspace(page: Page, name: string): Promise<string> {
  await expect(page).toHaveURL(/\/workspaces$/);
  await page.getByLabel("Name").fill(name);
  const slug = await page.getByLabel("Slug").inputValue();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  await expect(page.getByTestId("workspace-name")).toHaveText(name);
  return slug;
}

async function newUserPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

test("signup, workspace onboarding, device enrollment, offline grant and revocation", async ({
  page,
}) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await signup(page, `${unique("owner")}@example.com`, "Olive Owner");
  const slug = await createWorkspace(page, `Relay ${unique("ws")}`);

  const onboarding = page.getByTestId("onboarding");
  await expect(onboarding).toContainText("Enroll this device");
  await expect(onboarding.getByText("(to do)")).toHaveCount(3);

  // Add a site from the overview.
  await page.getByLabel("Name", { exact: true }).fill("North depot");
  await page.getByRole("button", { name: "Add site" }).click();
  await expect(page.getByText("North depot")).toBeVisible();

  // Enroll this browser: both sides compute the same short authentication string.
  await page.getByRole("link", { name: "Devices" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/devices$`));
  await page.getByRole("button", { name: "Enroll this browser" }).click();
  const localSas = await page.getByTestId("sas-local").textContent();
  expect(localSas).toMatch(/^\d{6}$/);
  await expect(page.getByTestId("sas-hub")).toHaveText(localSas ?? "");
  await page.getByRole("button", { name: "Codes match, finish enrollment" }).click();
  // The owner holds devices:approve, so the device is trusted immediately.
  await expect(page.getByTestId("this-device-status")).toHaveText("trusted");

  // Offline grant: issue with a device-signed request, cache trust data, verify without the hub.
  await page.getByRole("button", { name: "Request offline grant" }).click();
  await expect(page.getByTestId("grant-result")).toContainText("issued");
  await page.getByRole("button", { name: "Refresh keys and revocations" }).click();
  await expect(page.getByTestId("trust-info")).toContainText("epoch");
  await page.getByRole("button", { name: "Verify grant offline" }).click();
  await expect(page.getByTestId("grant-result")).toContainText("VALID");

  // Revoke the device. A verifier that has not seen the new list still accepts the grant (documented
  // partition behavior); after refreshing the signed revocation list it rejects it.
  const trustBefore = await page.getByTestId("trust-info").textContent();
  await page.getByTestId("device-list").getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByTestId("this-device-status")).toHaveText("revoked");
  await page.getByRole("button", { name: "Verify grant offline" }).click();
  await expect(page.getByTestId("grant-result")).toContainText("VALID");
  await page.getByRole("button", { name: "Refresh keys and revocations" }).click();
  await expect(page.getByTestId("trust-info")).not.toHaveText(trustBefore ?? "");
  await page.getByRole("button", { name: "Verify grant offline" }).click();
  // Revoking the device also revokes its grants; the verifier reports whichever check fails first.
  await expect(page.getByTestId("grant-result")).toHaveText(/^REJECTED: (grant|device) revoked$/);

  // A revoked device can no longer obtain grants from the hub.
  await expect(page.getByRole("button", { name: "Request offline grant" })).toBeDisabled();

  // The audit chain records these actions and verifies.
  await page.getByRole("link", { name: "Audit" }).click();
  await expect(page.getByText("device.revoke", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Verify chain" }).click();
  await expect(page.getByTestId("audit-report")).toContainText("Chain intact");
});

test("invitation link is accepted by the invited user in another browser", async ({
  page,
  browser,
}) => {
  const inviteeEmail = `${unique("field")}@example.com`;
  await signup(page, `${unique("admin")}@example.com`, "Ada Admin");
  const name = `Crew ${unique("ws")}`;
  await createWorkspace(page, name);
  await page.getByRole("link", { name: "Members" }).click();
  await page.getByLabel("Email").fill(inviteeEmail);
  await page.getByLabel("Role").first().selectOption("field");
  await page.getByRole("button", { name: "Create invitation" }).click();
  const url = await page.getByTestId("invite-url").textContent();
  expect(url).toContain("/invite/");
  const path = new URL(url ?? "").pathname;

  const invitee = await newUserPage(browser);
  // A different signed-in user cannot accept it.
  await signup(invitee, `${unique("intruder")}@example.com`, "Ivan Intruder", path);
  await expect(invitee.getByRole("button", { name: "Accept invitation" })).toBeVisible();
  await invitee.getByRole("button", { name: "Accept invitation" }).click();
  await expect(
    invitee.getByText("this invitation was sent to a different email address"),
  ).toBeVisible();
  await invitee.getByRole("button", { name: "Sign out" }).click();

  await signup(invitee, inviteeEmail, "Fern Field", path);
  await invitee.getByRole("button", { name: "Accept invitation" }).click();
  await expect(invitee.getByTestId("workspace-name")).toHaveText(name);
  await expect(invitee.getByText("Your roles: field")).toBeVisible();
  // Field workers cannot see member management.
  await expect(invitee.getByRole("link", { name: "Members" })).toHaveCount(0);

  // The link is single-use.
  await invitee.goto(path);
  await expect(invitee.getByText("invitation was already used")).toBeVisible();
  await invitee.context().close();
});

test("a user cannot reach another tenant's workspace through the UI or the API", async ({
  page,
  browser,
}) => {
  await signup(page, `${unique("a")}@example.com`, "Alice A");
  const slugA = await createWorkspace(page, `Alpha ${unique("ws")}`);
  const me = (await (await page.request.get("/hub/v1/auth/me")).json()) as {
    workspaces: { id: string }[];
  };
  const idA = me.workspaces[0]?.id ?? "";

  const other = await newUserPage(browser);
  await signup(other, `${unique("b")}@example.com`, "Bob B");
  await createWorkspace(other, `Beta ${unique("ws")}`);
  await other.goto(`/w/${slugA}`);
  await expect(other.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  for (const path of [
    `/hub/v1/workspaces/${idA}`,
    `/hub/v1/workspaces/${idA}/members`,
    `/hub/v1/workspaces/${idA}/devices`,
  ]) {
    const response = await other.request.get(path);
    expect(response.status(), path).toBe(404);
  }
  await other.context().close();
});

test("unauthenticated visitors are sent to sign in", async ({ page }) => {
  await page.goto("/workspaces");
  await expect(page).toHaveURL(/\/login\?next=%2Fworkspaces/);
  const response = await page.request.get("/hub/v1/auth/me");
  expect(response.status()).toBe(401);
});

test.describe("mobile viewport", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("onboarding and device pages fit without horizontal scrolling", async ({ page }) => {
    await signup(page, `${unique("mobile")}@example.com`, "Mo Bile");
    const slug = await createWorkspace(page, `Pocket ${unique("ws")}`);
    for (const path of [
      `/w/${slug}`,
      `/w/${slug}/devices`,
      `/w/${slug}/members`,
      `/w/${slug}/settings`,
    ]) {
      await page.goto(path);
      await expect(page.getByTestId("workspace-name")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});
