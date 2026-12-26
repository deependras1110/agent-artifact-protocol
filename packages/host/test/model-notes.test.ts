// A 3D model from a binary file, shown inside the protected frame, with notes from two people.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Browser, FrameLocator, Page } from "playwright-core";
import { Host } from "../src/server.ts";
import { launch, signIn, startProvider } from "./kit.ts";

const folder = fileURLToPath(new URL("../../../artifacts/model-notes", import.meta.url));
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

/** The share of the canvas that the model covers, and how many pixels have the color of its stripes. Reads the screen, not the canvas. */
async function picture(s: Someone) {
  const png = (await s.app.locator("canvas").screenshot()).toString("base64");
  return s.page.evaluate(async (png) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const back = data.slice(0, 3);
    let covered = 0, striped = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3) as unknown as [number, number, number];
      if (Math.abs(r - back[0]!) + Math.abs(g - back[1]!) + Math.abs(b - back[2]!) > 12) covered++;
      if (r > g * 1.6 && r > b * 2) striped++;
    }
    return { covered: covered / (data.length / 4), striped: striped / (data.length / 4) };
  }, png);
}

test("a folder of 25,000,000 bytes can be installed, and a larger one is refused clearly", async () => {
  const ann = await someone("ann");
  const temp = mkdtempSync(join(tmpdir(), "aap-large-"));
  try {
    cpSync(folder, temp, { recursive: true });
    writeFileSync(join(temp, "large.bin"), Buffer.alloc(25_000_000 - 200_000, 200));
    await ann.page.locator("#folder").setInputFiles(temp);
    await ann.page.waitForURL(/\/a\//, { timeout: 30_000 });
    await ann.app.getByRole("heading", { name: "Mug design" }).waitFor();
    await ann.page.goto(host.url);
    writeFileSync(join(temp, "large.bin"), Buffer.alloc(121_000_000, 200));
    await ann.page.locator("#folder").setInputFiles(temp);
    await ann.page.getByText("This is too large for this host.").waitFor({ timeout: 30_000 });
  } finally {
    rmSync(temp, { recursive: true });
  }
});

test("a model from a binary file is drawn, and people pin notes to it", async () => {
  const [ann, ben] = await Promise.all(["ann", "ben"].map(someone)) as [Someone, Someone];
  await ann.page.locator("#folder").setInputFiles(folder);
  await ann.page.waitForURL(/\/a\//);
  await ann.page.getByRole("button", { name: "Share and manage" }).click();
  await ann.page.getByLabel("The other person's user ID").fill(ben.id);
  await ann.page.getByLabel("Role").selectOption("contributor");
  await ann.page.getByRole("button", { name: "Share", exact: true }).click();
  await ann.page.locator("#members li", { hasText: "Ben Example" }).waitFor();
  await ben.page.goto(ann.page.url());

  // The shape comes from the file's numbers, and the stripes from the picture inside it.
  let seen = await picture(ben);
  for (let tries = 0; tries < 40 && seen.striped < 0.02; tries++) {
    await ben.page.waitForTimeout(100);
    seen = await picture(ben);
  }
  assert.ok(seen.covered > 0.1 && seen.covered < 0.8, `covered ${seen.covered}`);
  assert.ok(seen.striped > 0.02, `striped ${seen.striped}`);

  // Ben clicks the middle of the model and writes a note. Ann sees it, with a pin in the same place.
  const canvas = ben.app.locator("canvas");
  await canvas.click();
  await ben.app.getByLabel("Note for this place").fill("Too thin here <b>");
  await ben.app.getByRole("button", { name: "Save" }).click();
  await ann.app.locator("li", { hasText: "Too thin here <b>" }).getByText("Ben Example").waitFor();
  const pin = ben.app.locator("#pins span");
  await pin.waitFor();
  const [box, at] = [(await canvas.boundingBox())!, (await pin.boundingBox())!];
  assert.ok(Math.abs(at.x + at.width / 2 - box.x - box.width / 2) < 2 && Math.abs(at.y + at.height / 2 - box.y - box.height / 2) < 2, "the pin is where Ben clicked");
  assert.equal(await ben.app.locator("#pins .behind").count(), 0);
  if (process.env["AAP_SCREENSHOT"]) await ben.page.screenshot({ path: process.env["AAP_SCREENSHOT"] });

  // Turned to the other side, the pin is behind the mug.
  for (let i = 0; i < 21; i++) await canvas.press("ArrowRight");
  await ben.app.locator("#pins .behind").waitFor();

  // Dragging turns the model and adds no note.
  await ben.page.mouse.move(box.x + 100, box.y + 100);
  await ben.page.mouse.down();
  await ben.page.mouse.move(box.x + 200, box.y + 120, { steps: 5 });
  await ben.page.mouse.up();
  assert.ok(await ben.app.locator("#add").isHidden());

  await ann.app.getByRole("button", { name: "Delete Too thin here" }).click();
  await ben.app.locator("#pins span").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
