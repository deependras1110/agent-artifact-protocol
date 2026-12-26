// Runs the server the way an AI app does: as a program, through a real MCP client.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const template = new URL("../../create/template/", import.meta.url);
const starter = readdirSync(template).filter((name) => name !== "sdk.js").map((path) => ({ path, text: readFileSync(new URL(path, template), "utf8") }));
const temp = mkdtempSync(join(tmpdir(), "aap-mcp-"));
const open: Client[] = [];
after(async () => {
  await Promise.all(open.map((client) => client.close()));
  rmSync(temp, { recursive: true });
});

const freePort = () => new Promise<number>((done) => {
  const server = createHttpServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => done(port));
  });
});

async function connect(db: string, port: number, mode: "legacy" | "auto" = "legacy", settings: Record<string, string> = {}) {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["--disable-warning=ExperimentalWarning", main], cwd: temp, stderr: "inherit",
    env: { PATH: process.env["PATH"]!, HOME: temp, AAP_DB: join(temp, db), AAP_PORT: String(port), AAP_LOCAL_NAME: "Ann", ...settings },
  }));
  open.push(client);
  const use = async (name: string, args: Record<string, unknown> = {}) => {
    const maker = name === "create_artifact" || name === "update_artifact" ? { made_by: "Claude" } : {};
    const result: any = await client.callTool({ name, arguments: { ...maker, ...args } });
    return { failed: result.isError === true, text: result.content.map((c: any) => c.text).join("\n") as string };
  };
  const create = async (files = starter) => {
    const { failed, text } = await use("create_artifact", { files });
    assert.ok(!failed, text);
    return text.match(/Artifact ID: ([\w-]+)/)![1]!;
  };
  return { client, use, create };
}

for (const mode of ["legacy", "auto"] as const) {
  test(`an AI app that speaks ${mode === "legacy" ? "the older" : "the newest"} MCP can make, read and change an artifact`, async () => {
    const { client, use, create } = await connect(`${mode}.db`, await freePort(), mode);
    assert.equal(client.getNegotiatedProtocolVersion()! >= "2026", mode === "auto");
    assert.match(client.getInstructions()!, /read_guide/);
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ["create_artifact", "get_artifact", "list_artifacts", "read_guide", "update_artifact"]);

    const guide = await use("read_guide");
    for (const { text } of starter) assert.ok(guide.text.includes(text.trimEnd()));
    assert.match(guide.text, /newKey\(\)/);

    assert.match((await use("list_artifacts")).text, /no artifacts/);
    const artifact = await create();
    assert.match((await use("list_artifacts")).text, new RegExp(`"Shared list", ID ${artifact}`));

    const got = await use("get_artifact", { artifact });
    assert.match(got.text, /^Revision 1\. Files: aap\.json, app\.js, index\.html, style\.css, sdk\.js/);
    assert.ok(!got.text.includes("----- sdk.js"));
    assert.match((await use("get_artifact", { artifact, paths: ["sdk.js"] })).text, /----- sdk\.js/);

    const updated = await use("update_artifact", {
      artifact, base_revision: 1, write: [{ path: "about.html", text: "<p>Hi" }], edit: [{ path: "aap.json", old_text: '"version": "0.1.0"', new_text: '"version": "0.2.0"' }], remove: ["style.css"],
    });
    assert.match(updated.text, /revision 2/);
    assert.match((await use("get_artifact", { artifact })).text, /^Revision 2\. Files: aap\.json, app\.js, index\.html, sdk\.js, about\.html[^]*0\.2\.0/);
  });
}

test("mistakes are explained, and change nothing", async () => {
  const { use, create } = await connect("mistakes.db", await freePort());
  const aap = starter.find((f) => f.path === "aap.json")!;
  const others = starter.filter((f) => f !== aap);
  const wrong: [files: unknown[], message: RegExp][] = [
    [others, /exactly one aap\.json/],
    [[...others, { path: "aap.json", text: "{" }], /not valid JSON/],
    [[...others, { path: "aap.json", text: "[]" }], /JSON object/],
    [[...others, { path: "aap.json", text: aap.text.replace('["viewer"]', '["everyone"]') }], /items.*read/],
    [[aap], /entry/],
    [[...starter, { path: "../x", text: "" }], /\.\.\/x/],
  ];
  for (const [files, message] of wrong) {
    const { failed, text } = await use("create_artifact", { files });
    assert.ok(failed);
    assert.match(text, message);
  }
  assert.match((await use("list_artifacts")).text, /no artifacts/);

  const artifact = await create();
  const edit = (path: string, old_text: string) => ({ edit: [{ path, old_text, new_text: "" }] });
  for (const [changes, message] of [
    [{}, /at least one/], [edit("app.js", "not there"), /0 times/], [edit("app.js", "const"), /\d\d times/], [edit("gone.js", "x"), /not in the artifact/], [{ remove: ["gone.js"] }, /not in the artifact/],
    [{ remove: ["index.html"] }, /entry/], [{ write: [{ path: "a", text: "" }, { path: "a", text: "" }] }, /twice/], [{ write: [{ path: "a", text: "x" }], ...edit("a", "x") }, /both/],
    [{ write: [{ path: "a", text: "x" }], ...edit("app.js", "not there") }, /0 times/],
  ] as [object, RegExp][]) {
    const { failed, text } = await use("update_artifact", { artifact, base_revision: 1, ...changes });
    assert.ok(failed);
    assert.match(text, message);
  }
  assert.match((await use("update_artifact", { artifact, base_revision: 7, remove: ["style.css"] })).text, /now at revision 1/);
  assert.match((await use("get_artifact", { artifact })).text, /^Revision 1\./);
  for (const tool of ["get_artifact", "update_artifact"]) assert.ok((await use(tool, { artifact: "nope", base_revision: 1, remove: ["x"] })).failed);
});

test("every AI that makes or changes an artifact is named in it, once", async () => {
  const { client, use, create } = await connect("makers.db", await freePort());
  const makers = async (artifact: string) => JSON.parse((await use("get_artifact", { artifact, paths: ["aap.json"] })).text.split("----- aap.json -----\n")[1]!).madeBy;
  const [claude, chatgpt] = ["Claude", "ChatGPT"].map((name) => ({ type: "agent", name }));
  const artifact = await create();
  assert.deepEqual(await makers(artifact), [claude]);
  const change = (base_revision: number, made_by: string) => use("update_artifact", { artifact, base_revision, made_by, write: [{ path: "a.txt", text: `${base_revision}` }] });
  for (const [i, name] of ["ChatGPT", "chatgpt ", "Claude"].entries()) assert.ok(!(await change(i + 1, name)).failed);
  assert.deepEqual(await makers(artifact), [claude, chatgpt]);

  // An AI that leaves out its name is told so.
  const nameless: any = await client.callTool({ name: "create_artifact", arguments: { files: starter } });
  assert.ok(nameless.isError);
  assert.match(nameless.content[0].text, /made_by/);

  // A full list does not block a change, and a wrong one is explained.
  const withMakers = (madeBy: unknown) => starter.map((f) => (f.path === "aap.json" ? { ...f, text: JSON.stringify({ ...JSON.parse(f.text), madeBy }) } : f));
  const full = Array.from({ length: 20 }, (_, i) => ({ type: "person", name: `Person ${i}` }));
  assert.deepEqual(await makers(await create(withMakers(full))), full);
  for (const wrong of ["Claude", [null], [{ type: "agent", name: 5 }]]) assert.match((await use("create_artifact", { files: withMakers(wrong) })).text, /madeBy/);
});

test("an AI can take files from the folder that the person chose, and from nowhere else", async () => {
  const folder = join(temp, "files");
  mkdirSync(join(folder, "models/.private"), { recursive: true });
  const bytes = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0, 255, 254, 128]);
  for (const name of ["mug.glb", "models/cup.glb", ".env", "models/.private/key", "../secret.txt"]) writeFileSync(join(folder, name), bytes);
  writeFileSync(join(folder, "notes.txt"), "héllo");
  symlinkSync("../secret.txt", join(folder, "out.glb"));
  symlinkSync("..", join(folder, "up"));
  symlinkSync(".env", join(folder, "env.glb"));
  symlinkSync("mug.glb", join(folder, "same.glb"));
  writeFileSync(join(folder, "large.bin"), "");
  truncateSync(join(folder, "large.bin"), 25_000_001);

  const { use, create } = await connect("files.db", await freePort(), "legacy", { AAP_FILES: folder });
  const artifact = await create([...starter, { path: "model.glb", from: "mug.glb" }, { path: "notes.txt", from: "notes.txt" }] as any);
  const add = (from: string, base_revision: number) => use("update_artifact", { artifact, base_revision, write: [{ path: "added.glb", from }] });
  for (const [i, name] of ["models/cup.glb", "same.glb"].entries()) assert.match((await add(name, i + 1)).text, new RegExp(`revision ${i + 2}`));
  const got = await use("get_artifact", { artifact });
  assert.match(got.text, /model\.glb \(not text\)/);
  assert.match(got.text, /----- notes\.txt -----\nhéllo/);
  const db = new DatabaseSync(join(temp, "files.db"), { readOnly: true });
  const files = JSON.parse((db.prepare("SELECT files FROM artifacts").get() as any).files);
  db.close();
  for (const path of ["model.glb", "added.glb"]) assert.deepEqual(Buffer.from(files.find((f: any) => f.path === path).base64, "base64"), bytes);

  for (const name of ["../secret.txt", "out.glb", "up/secret.txt", "up/files/mug.glb/../../secret.txt", ".env", "env.glb", "models/.private/key", join(folder, "mug.glb"), "gone.glb", "models", "", ".", "large.bin"]) {
    const { failed, text } = await add(name, 3);
    assert.ok(failed, name);
    assert.match(text, /cannot be used/, name);
  }
  // A link that leads outside looks the same as a file that is not there.
  const answer = async (name: string) => (await add(name, 3)).text.replace(name, "");
  assert.equal(await answer("out.glb"), await answer("gone.glb"));
  for (const file of [{ path: "x" }, { path: "x", text: "", from: "mug.glb" }]) assert.match((await use("update_artifact", { artifact, base_revision: 3, write: [file] })).text, /either "text" or "from"/);
  assert.match((await use("get_artifact", { artifact })).text, /^Revision 3\./);
});

test("without a chosen folder, an AI cannot take any file", async () => {
  const { use } = await connect("no-files.db", await freePort());
  const { failed, text } = await use("create_artifact", { files: [...starter, { path: "a.glb", from: "a.glb" }] });
  assert.ok(failed);
  assert.match(text, /AAP_FILES/);
  assert.match((await use("list_artifacts")).text, /no artifacts/);
});

test("a plain document does not get the SDK", async () => {
  const { use, create } = await connect("document.db", await freePort());
  const artifact = await create([
    { path: "aap.json", text: JSON.stringify({ aap: "0.1", id: "note", name: "Note", version: "1", entry: "index.html" }) },
    { path: "index.html", text: "<h1>Note</h1>" },
  ]);
  assert.match((await use("get_artifact", { artifact })).text, /Files: aap\.json, index\.html\n/);
});

test("two AI apps share one host, and the second takes over when the first closes", async () => {
  const port = await freePort();
  const first = await connect("shared.db", port);
  const second = await connect("shared.db", port);
  const artifact = await first.create();
  assert.match((await second.use("get_artifact", { artifact })).text, new RegExp(`http://localhost:${port}/a/${artifact}`));
  await first.client.close();
  await assert.rejects(fetch(`http://localhost:${port}/`));
  await second.use("get_artifact", { artifact });
  assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);

  // A host with other data is not mistaken for this one.
  const other = await connect("other.db", port);
  const made = await other.use("create_artifact", { files: starter });
  assert.ok(!made.failed);
  assert.match(made.text, /AAP_PORT/);
  assert.ok(!made.text.includes("http"));
});
