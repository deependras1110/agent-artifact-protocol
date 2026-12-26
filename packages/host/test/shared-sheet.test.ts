// The shared sheet, used by an owner and two teammates at the same time.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Browser, FrameLocator, Page } from "playwright-core";
import { Host } from "../src/server.ts";
import { launch, signIn, startProvider } from "./kit.ts";

const folder = fileURLToPath(new URL("../../../artifacts/shared-sheet", import.meta.url));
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
});

const errors: string[] = [];
interface Someone { page: Page; app: FrameLocator; id: string }
async function someone(name: string): Promise<Someone> {
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page, host.url, name);
  return { page, app: page.frameLocator("iframe"), id: (await page.locator("#me").textContent())! };
}
const cell = (s: Someone, name: string) => s.app.getByLabel(name, { exact: true });
async function type(s: Someone, name: string, text: string) {
  await cell(s, name).fill(text);
  await cell(s, name).press("Enter");
}
async function shows(s: Someone, name: string, text: string) {
  await s.app.locator(`input[data-cell="${name}"]:not(:focus)`).waitFor();
  for (let tries = 0; tries < 80; tries++) {
    if ((await cell(s, name).inputValue()) === text) return;
    await s.page.waitForTimeout(50);
  }
  assert.equal(await cell(s, name).inputValue(), text, name);
}
const paste = (s: Someone, name: string, text: string) => cell(s, name).evaluate((node, text) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  node.focus();
  node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}, text);

test("three people fill in one sheet, and nobody's value is lost", async () => {
  const [ann, ben, cy] = await Promise.all(["ann", "ben", "cy"].map(someone)) as [Someone, Someone, Someone];
  await ann.page.locator("#folder").setInputFiles(folder);
  await ann.page.waitForURL(/\/a\//);
  await ann.page.getByRole("button", { name: "Share and manage" }).click();
  for (const [who, role, name] of [[ben, "contributor", "Ben"], [cy, "viewer", "Cy"]] as const) {
    await ann.page.getByLabel("The other person's user ID").fill(who.id);
    await ann.page.getByLabel("Role").selectOption(role);
    await ann.page.getByRole("button", { name: "Share", exact: true }).click();
    await ann.page.locator("#members li", { hasText: `${name} Example, ${role}` }).waitFor();
  }
  await Promise.all([ben, cy].map((s) => s.page.goto(ann.page.url())));
  for (const s of [ann, ben, cy]) await cell(s, "J30").waitFor();
  assert.equal(await cy.app.locator("input:not([readonly])").count(), 0, "a viewer cannot type");

  // Many small saves at the same time, in different cells. A formula follows them for everyone.
  await type(ann, "C1", "=SUM(A1:B10)");
  await Promise.all([ann, ben].map(async (s, column) => {
    for (let row = 1; row <= 10; row++) await type(s, `${"AB"[column]}${row}`, String(row));
  }));
  for (const s of [ann, ben, cy]) await shows(s, "C1", "110");

  // Both are in the same empty cell. The second one is told, and chooses.
  await cell(ann, "D1").fill("from Ann");
  await cell(ben, "D1").fill("from Ben");
  await cell(ann, "D1").press("Enter");
  await shows(cy, "D1", "from Ann");
  assert.equal(await cell(ben, "D1").inputValue(), "from Ben", "a refresh keeps what is being typed");
  await cell(ben, "D1").press("Enter");
  await ben.app.getByText("Ann Example changed D1 to “from Ann” while you typed “from Ben”.").waitFor();
  await ben.app.getByRole("button", { name: "Use mine" }).click();
  await shows(cy, "D1", "from Ben");

  // The same in a cell that has a value.
  await cell(ann, "A1").fill("100");
  await cell(ben, "A1").fill("200");
  await cell(ann, "A1").press("Enter");
  await shows(cy, "A1", "100");
  await cell(ben, "A1").press("Enter");
  await ben.app.getByRole("button", { name: "Keep theirs" }).click();
  for (const s of [ann, ben, cy]) await shows(s, "C1", "209");

  // A block from another spreadsheet, and a value that looks like HTML.
  await paste(ben, "E1", "Item\tPrice\r\nTea\t4\r\n<img src=x>\t=F2*2\r\n");
  for (const s of [ann, cy]) {
    await shows(s, "F3", "8");
    await shows(s, "E3", "<img src=x>");
  }

  // Ann changes a cell while Ben pastes over it. His page has not heard of that yet, so none of his block is saved.
  let held = false;
  await ben.page.route("**/message/**", async (route) => {
    if (!held && route.request().postData()!.includes("storage/batch")) {
      held = true;
      await type(ann, "I2", "Ann was first");
      await shows(cy, "I2", "Ann was first");
    }
    await route.continue();
  });
  await paste(ben, "H1", "1\t2\n3\t4");
  await ben.app.getByText("Nothing was pasted. Someone else just changed I2.").waitFor();
  for (const name of ["H1", "H2", "I1"]) await shows(cy, name, "");

  // More than one call can hold.
  await paste(ben, "A11", Array.from({ length: 20 }, (_, y) => Array.from({ length: 10 }, (_, x) => y * 10 + x).join("\t")).join("\n"));
  await ben.app.getByText("Pasted 200 cells.").waitFor();
  await shows(cy, "J30", "199");

  // Emptying a cell, and errors in formulas.
  await type(ann, "F2", "");
  await type(ann, "G1", "=G2");
  await type(ben, "G2", "=G1");
  await shows(cy, "F3", "0");
  await shows(cy, "G1", "#CYCLE!");

  if (process.env["AAP_SCREENSHOT"]) await cy.page.screenshot({ path: process.env["AAP_SCREENSHOT"] });
  assert.deepEqual(errors, []);
});
