// A new artifact from the starter template, used by an owner, a teammate and a visitor.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { create } from "@aap/create";
import type { Browser, FrameLocator, Page } from "playwright-core";
import { Host } from "../src/server.ts";
import { launch, signIn, startProvider } from "./kit.ts";

const temp = mkdtempSync(join(tmpdir(), "aap-starter-"));
let browser: Browser, provider: Awaited<ReturnType<typeof startProvider>>, host: Host;
before(async () => {
  [browser, provider] = await Promise.all([launch(), startProvider()]);
  provider.allow("http://localhost:1");
  host = await Host.start({ provider: { issuer: provider.issuer, clientId: provider.client.client_id, clientSecret: provider.client.client_secret } });
  provider.allow(host.url);
});
after(async () => {
  await browser?.close();
  host?.close();
  provider?.close();
  rmSync(temp, { recursive: true });
});

const errors: string[] = [];
async function open(name?: string): Promise<{ page: Page; app: FrameLocator; id: string }> {
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  if (name) await signIn(page, host.url, name);
  return { page, app: page.frameLocator("iframe"), id: name ? (await page.locator("#me").textContent())! : "" };
}

test("the starter works for a team as it is", async () => {
  const folder = join(temp, "snacks");
  create(folder, "Team snacks");
  const [ann, ben, visitor] = await Promise.all([open("ann"), open("ben"), open()]);
  await ann.page.locator("#folder").setInputFiles(folder);
  await ann.page.waitForURL(/\/a\//);
  await ann.app.getByRole("heading", { name: "Team snacks" }).waitFor();
  await ann.app.getByText("Nothing here yet.").waitFor();

  await ann.page.getByRole("button", { name: "Share and manage" }).click();
  await ann.page.getByLabel("The other person's user ID").fill(ben.id);
  await ann.page.getByLabel("Role").selectOption("contributor");
  await ann.page.getByRole("button", { name: "Share", exact: true }).click();
  await ann.page.locator("#members li", { hasText: "Ben Example" }).waitFor();
  await ann.page.locator("#public").click();
  await Promise.all([
    ann.page.waitForResponse((r) => r.request().postData()?.includes("sharing/setPublic") ?? false),
    ann.page.getByRole("button", { name: "Continue" }).click(),
  ]);
  await Promise.all([ben, visitor].map((s) => s.page.goto(ann.page.url())));

  // Ben adds two items. Everyone sees them, with his name.
  for (const title of ["Apples <img src=x>", "Nuts"]) {
    await ben.app.getByLabel("New item").fill(title);
    await ben.app.getByRole("button", { name: "Add" }).click();
    await ben.app.getByRole("checkbox", { name: title }).waitFor();
  }
  for (const s of [ann, visitor]) {
    await s.app.locator("li", { hasText: "Nuts" }).getByText("Ben Example").waitFor();
    assert.equal(await s.app.locator("li").count(), 2);
    assert.equal(await s.app.locator("li img").count(), 0);
  }

  // A visitor can only read.
  assert.equal(await visitor.app.locator("form:visible, li button:visible").count(), 0);
  assert.ok(await visitor.app.getByRole("checkbox", { name: "Nuts" }).isDisabled());

  // Ann ticks an item while Ben's place in the page is on it. He keeps his place.
  const box = ben.app.getByRole("checkbox", { name: "Nuts" });
  await box.focus();
  await ann.app.getByRole("checkbox", { name: "Nuts" }).check();
  await ben.app.locator("li span.done", { hasText: "Nuts" }).waitFor();
  assert.ok(await box.isChecked());
  assert.ok(await box.evaluate((node) => node === document.activeElement));

  // Ann adds one that only Ann can delete, and then deletes one of Ben's.
  await ann.app.getByLabel("New item").fill("Tea");
  await ann.app.getByRole("button", { name: "Add" }).click();
  await ben.app.getByRole("checkbox", { name: "Tea" }).waitFor();
  assert.equal(await ben.app.getByRole("button", { name: "Delete Tea" }).count(), 0);
  await ann.app.getByRole("button", { name: "Delete Apples" }).click();
  await ben.app.getByRole("checkbox", { name: "Apples" }).waitFor({ state: "detached" });
  assert.equal(await visitor.app.locator("li").count(), 2);

  if (process.env["AAP_SCREENSHOT"]) await ben.page.screenshot({ path: process.env["AAP_SCREENSHOT"] });
  assert.deepEqual(errors, []);
});
