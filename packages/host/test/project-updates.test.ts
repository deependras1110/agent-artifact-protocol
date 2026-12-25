// The project update page, used by an owner and two teammates who sign in through a provider.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Browser, FrameLocator, Page } from "playwright-core";
import { Host } from "../src/server.ts";
import { launch, signIn, startProvider } from "./kit.ts";

const folder = fileURLToPath(new URL("../../../artifacts/project-updates", import.meta.url));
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

interface Someone { page: Page; app: FrameLocator; id: string; errors: string[] }
async function someone(name: string): Promise<Someone> {
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page, host.url, name);
  return { page, app: page.frameLocator("iframe"), id: (await page.locator("#me").textContent())!, errors };
}
const update = (s: Someone, text: string) => s.app.locator("article", { hasText: text });

test("a team posts updates and comments, and nobody's work is lost", async () => {
  const [ann, ben, cy, dee] = await Promise.all(["ann", "ben", "cy", "dee"].map(someone)) as [Someone, Someone, Someone, Someone];

  // Ann installs the page from its folder, and shares it.
  await ann.page.locator("#folder").setInputFiles(folder);
  await ann.page.waitForURL(/\/a\//);
  const url = ann.page.url();
  assert.equal((await ben.page.goto(url))!.status(), 404, "private until shared");
  await ann.page.getByRole("button", { name: "Share and manage" }).click();
  for (const [who, role] of [[ben, "contributor"], [cy, "contributor"], [dee, "viewer"]] as const) {
    await ann.page.getByLabel("The other person's user ID").fill(who.id);
    await ann.page.getByLabel("Role").selectOption(role);
    await ann.page.getByRole("button", { name: "Share", exact: true }).click();
    await ann.page.locator("#members li", { hasText: `Example, ${role}` }).filter({ hasText: who === ben ? "Ben" : who === cy ? "Cy" : "Dee" }).waitFor();
  }
  await Promise.all([ben, cy, dee].map((s) => s.page.goto(url)));

  // An update by Ben reaches everyone without a reload, with his name from the provider.
  await ben.app.getByLabel("What changed?").fill("Lease signed <img src=x onerror=alert(1)>");
  await ben.app.locator("#post select").selectOption("at-risk");
  await ben.app.getByRole("button", { name: "Post update" }).click();
  for (const s of [ann, ben, cy, dee]) {
    await update(s, "Lease signed <img").waitFor();
    assert.match((await update(s, "Lease signed").locator(".meta").first().textContent())!, /At risk.*Ben Example/);
  }
  assert.equal(await ann.app.locator("article img").count(), 0, "text from people is never HTML");

  // Cy comments. Only Cy can edit that, and only Cy and the owner can delete it.
  await update(cy, "Lease").getByLabel("Comment").fill("Great news");
  await update(cy, "Lease").getByRole("button", { name: "Comment" }).click();
  for (const [s, edit, remove] of [[ann, 0, 1], [ben, 0, 0], [cy, 1, 1], [dee, 0, 0]] as const) {
    const comment = s.app.locator("li", { hasText: "Great news" });
    await comment.waitFor();
    assert.match((await comment.textContent())!, /Cy Example/);
    assert.equal(await comment.getByRole("button", { name: "Edit" }).count(), edit);
    assert.equal(await comment.getByRole("button", { name: "Delete" }).count(), remove);
  }

  // A viewer sees no way to write.
  assert.equal(await dee.app.locator("form:visible").count(), 0);

  // Ben edits in two tabs. The second save is stopped, shows the newer text, and keeps what he typed.
  const second = { ...ben, page: await ben.page.context().newPage() } as Someone;
  await second.page.goto(url);
  second.app = second.page.frameLocator("iframe");
  for (const s of [ben, second]) await update(s, "Lease").getByRole("button", { name: "Edit" }).click();
  await ben.app.locator("article textarea").fill("Lease signed on Monday");
  await second.app.locator("article textarea").fill("Lease signed on Tuesday");
  await ben.app.getByRole("button", { name: "Save" }).click();
  await update(cy, "Lease signed on Monday").waitFor();
  assert.equal(await second.app.locator("article textarea").inputValue(), "Lease signed on Tuesday", "a refresh keeps what is being typed");
  await second.app.getByRole("button", { name: "Save" }).click();
  await second.app.getByText("Not saved, because this changed").waitFor();
  await second.app.locator("article q", { hasText: "Lease signed on Monday" }).waitFor();
  assert.equal(await second.app.locator("article textarea").inputValue(), "Lease signed on Tuesday");
  await second.app.getByRole("button", { name: "Save" }).click();
  await update(cy, "Lease signed on Tuesday").waitFor();

  // Ann is typing a comment when something else changes on the page.
  const draft = update(ann, "Lease").getByLabel("Comment");
  await draft.fill("Half a th");
  await cy.app.getByLabel("What changed?").fill("Second update");
  await cy.app.getByRole("button", { name: "Post update" }).click();
  await update(ann, "Second update").waitFor();
  await draft.pressSequentially("ought");
  assert.equal(await draft.inputValue(), "Half a thought");

  // Ann installs a new version that adds a field and lets Ben and Cy delete anything. She has to approve that. Nothing is lost.
  const next = mkdtempSync(join(tmpdir(), "aap-next-"));
  try {
    cpSync(folder, next, { recursive: true });
    const description = JSON.parse(readFileSync(join(next, "aap.json"), "utf8"));
    description.version = "0.2.0";
    description.collections.updates.schema.properties.dueDate = { type: "string" };
    description.collections.updates.access.delete = ["contributor"];
    writeFileSync(join(next, "aap.json"), JSON.stringify(description));
    writeFileSync(join(next, "index.html"), readFileSync(join(next, "index.html"), "utf8").replace("<h1>Project updates", "<h1>Project updates two"));
    await ann.page.locator("#folder").setInputFiles(next);
    await ann.page.locator("#ask li", { hasText: "contributor can delete updates" }).waitFor();
    await ann.page.getByRole("button", { name: "Continue" }).click();
    await ann.app.getByRole("heading", { name: "Project updates two" }).waitFor();
  } finally {
    rmSync(next, { recursive: true });
  }
  await update(ann, "Lease signed on Tuesday").locator("li", { hasText: "Great news" }).waitFor();

  // Everything can be taken along, with the right authors.
  await ann.page.getByRole("button", { name: "Share and manage" }).click();
  const [download] = await Promise.all([ann.page.waitForEvent("download"), ann.page.getByRole("button", { name: "Export everything" }).click()]);
  const all = JSON.parse(readFileSync(await download.path(), "utf8"));
  assert.deepEqual(all.records.updates.map((r: any) => [r.author, r.version, r.data]), [
    [ben.id, 3, { text: "Lease signed on Tuesday", status: "at-risk" }], [cy.id, 1, { text: "Second update", status: "on-track" }],
  ]);
  assert.deepEqual(all.records.comments.map((r: any) => [r.author, r.data.text]), [[cy.id, "Great news"]]);
  assert.deepEqual(all.people.map((p: any) => [p.name, p.subject]).sort(), [["Ann Example", "ann"], ["Ben Example", "ben"], ["Cy Example", "cy"], ["Dee Example", "dee"]]);

  // Ann deletes the artifact. It stops working for Ben, who still has it open.
  await ann.page.getByRole("button", { name: "Delete", exact: true }).click();
  await ann.page.getByRole("button", { name: "Continue" }).click();
  await ann.page.waitForURL(`${host.url}/`);
  await ann.page.getByText("None yet.").waitFor();
  await ben.app.getByLabel("What changed?").fill("Too late");
  await ben.app.getByRole("button", { name: "Post update" }).click();
  await ben.app.getByText("This no longer exists.").waitFor();
  assert.equal((await ben.page.goto(url))!.status(), 404);
  for (const s of [ann, ben, cy, dee]) assert.deepEqual(s.errors, []);
});
