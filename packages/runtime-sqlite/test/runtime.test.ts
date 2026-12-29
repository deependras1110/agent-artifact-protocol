// Tests for things that belong to this runtime and not to the spec.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Description } from "@aap/interface";
import { mergePatch } from "../src/data.ts";
import { Runtime } from "../src/index.ts";
import { uuidv7 } from "../src/uuid.ts";

const folder = mkdtempSync(join(tmpdir(), "aap-"));
after(() => rmSync(folder, { recursive: true }));

const files = [{ path: "index.html", text: "" }];
const all = { read: ["viewer"], create: ["contributor"], update: ["contributor"], delete: ["contributor"] } as const;
const description = {
  aap: "0.1", id: "test", name: "Test", version: "1", entry: "index.html",
  collections: { notes: { schema: { type: "object", properties: { n: { type: "integer" }, text: { type: "string" } } }, access: all } },
} as unknown as Description;

let next = 0;
function call(runtime: Runtime, session: string, method: string, params: object): any {
  const response = runtime.handle(session, { jsonrpc: "2.0", id: ++next, method, params }) as any;
  if (response.error) throw Object.assign(new Error(response.error.message), response.error.data);
  return response.result;
}

test("a database from before publicWrite opens, and its public artifacts are read-only for strangers", () => {
  const path = join(folder, "old.db");
  let runtime = new Runtime({ path, localAccount: "Ann" });
  const { artifact } = call(runtime, runtime.signInLocally(), "artifacts/install", { description, files });
  call(runtime, runtime.signInLocally(), "sharing/setPublic", { artifact, public: true, publicWrite: true });
  runtime.close();
  const db = new DatabaseSync(path);
  db.exec("ALTER TABLE artifacts DROP COLUMN publicWrite");
  db.close();

  runtime = new Runtime({ path, localAccount: "Ann" });
  const { public: isPublic, publicWrite } = call(runtime, runtime.signInLocally(), "sharing/get", { artifact });
  assert.deepEqual([isPublic, publicWrite], [true, false]);
  runtime.close();
});

test("one person can use a local account, and data survives a restart", () => {
  const path = join(folder, "local.db");
  let runtime = new Runtime({ path, localAccount: "Ann" });
  const { artifact } = call(runtime, runtime.signInLocally(), "artifacts/install", { description, files });
  const opened = runtime.open(runtime.signInLocally(), artifact);
  const { record } = call(runtime, opened, "storage/create", { collection: "notes", data: { n: 1 } });
  const me = call(runtime, opened, "identity/me", {});
  runtime.close();

  runtime = new Runtime({ path, localAccount: "Ann" });
  const again = runtime.open(runtime.signInLocally(), artifact);
  assert.deepEqual(call(runtime, again, "identity/me", {}), me);
  assert.deepEqual(call(runtime, again, "storage/list", { collection: "notes" }).records, [record]);
  const { people } = call(runtime, runtime.signInLocally(), "export/all", { artifact });
  assert.deepEqual(people, [me.user], "a local account has no issuer or subject");
  runtime.close();
});

test("a local account needs to be turned on, and cannot be mixed with providers", () => {
  assert.throws(() => new Runtime().signInLocally());
  assert.throws(() => new Runtime({ localAccount: "Ann", issuers: [{ issuer: "x", audience: "y", jwks: { keys: [] } }] }));
});

test("an ended session can do nothing", () => {
  const runtime = new Runtime({ localAccount: "Ann" });
  const session = runtime.signInLocally();
  runtime.endSession(session);
  assert.throws(() => call(runtime, session, "artifacts/install", { description, files }), { code: "not_signed_in" });
});

test("several processes can use one database without losing changes", async () => {
  const path = join(folder, "shared.db");
  const runtime = new Runtime({ path, localAccount: "Ann" });
  const { artifact } = call(runtime, runtime.signInLocally(), "artifacts/install", { description, files });
  const opened = runtime.open(runtime.signInLocally(), artifact);
  const { record } = call(runtime, opened, "storage/create", { collection: "notes", data: { n: 0 } });
  const script = `
    import { Runtime } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
    const r = new Runtime({ path: ${JSON.stringify(path)}, localAccount: "Ann" });
    const s = r.open(r.signInLocally(), ${JSON.stringify(artifact)});
    const call = (method, params) => r.handle(s, { jsonrpc: "2.0", id: 1, method, params });
    let conflicts = 0;
    for (let done = 0; done < 50; ) {
      const { record } = call("storage/get", { collection: "notes", id: ${JSON.stringify(record.id)} }).result;
      const answer = call("storage/update", { collection: "notes", id: record.id, version: record.version, changes: { n: record.data.n + 1 } });
      if (answer.result) done++;
      else if (answer.error.data.code === "conflict") conflicts++;
      else throw new Error(JSON.stringify(answer.error));
    }`;
  await Promise.all(
    [1, 2, 3, 4].map(() => new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", script], { stdio: "inherit" });
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`exit code ${code}`))));
    })),
  );
  const now = call(runtime, opened, "storage/get", { collection: "notes", id: record.id }).record;
  assert.deepEqual([now.data.n, now.version], [200, 201]);
  runtime.close();
});

test("very deep or very large data is refused without a crash", () => {
  const runtime = new Runtime({ localAccount: "Ann" });
  const { artifact } = call(runtime, runtime.signInLocally(), "artifacts/install", { description, files });
  const opened = runtime.open(runtime.signInLocally(), artifact);
  const { record } = call(runtime, opened, "storage/create", { collection: "notes", data: {} });
  const deep = JSON.parse("[".repeat(200_000) + "]".repeat(200_000));
  for (const text of [deep, "x".repeat(100_000)]) {
    assert.throws(() => call(runtime, opened, "storage/create", { collection: "notes", data: { text } }), { code: "limit_exceeded" });
    assert.throws(() => call(runtime, opened, "storage/update", { collection: "notes", id: record.id, version: 1, changes: { text } }), { code: "limit_exceeded" });
  }
});

test("merge patch follows the examples in RFC 7396, appendix A", () => {
  const examples: [unknown, unknown, unknown][] = [
    [{ a: "b" }, { a: "c" }, { a: "c" }], [{ a: "b" }, { b: "c" }, { a: "b", b: "c" }], [{ a: "b" }, { a: null }, {}], [{ a: "b", b: "c" }, { a: null }, { b: "c" }],
    [{ a: ["b"] }, { a: "c" }, { a: "c" }], [{ a: "c" }, { a: ["b"] }, { a: ["b"] }], [{ a: { b: "c" } }, { a: { b: "d", c: null } }, { a: { b: "d" } }],
    [{ a: [{ b: "c" }] }, { a: [1] }, { a: [1] }], [["a", "b"], ["c", "d"], ["c", "d"]], [{ a: "b" }, ["c"], ["c"]], [{ a: "foo" }, null, null], [{ a: "foo" }, "bar", "bar"],
    [{ e: null }, { a: 1 }, { e: null, a: 1 }], [[1, 2], { a: "b", c: null }, { a: "b" }], [{}, { a: { bb: { ccc: null } } }, { a: { bb: {} } }],
  ];
  for (const [target, patch, result] of examples) assert.deepEqual(mergePatch(target as any, patch as any), result);
});

test("IDs are valid UUIDs and sort in the order they were made", () => {
  const made = Array.from({ length: 10_000 }, uuidv7);
  assert.ok(made.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)));
  assert.deepEqual([...made].sort(), made);
  assert.ok(Math.abs(parseInt(made[0]!.replaceAll("-", "").slice(0, 12), 16) - Date.now()) < 5000);
});

test("an update that waits for the owner is checked again when they approve it", () => {
  const runtime = new Runtime({ localAccount: "Ann" });
  const ann = runtime.signInLocally();
  const { artifact } = call(runtime, ann, "artifacts/install", { description, files });
  const next = (change: (d: any) => void) => {
    const copy = structuredClone(description) as any;
    change(copy);
    return { artifact, baseRevision: 1, description: copy, files };
  };
  const name = Object.keys(description.collections!)[0]!;
  const looser = next((d) => (d.collections[name].access.delete = ["viewer"]));
  assert.throws(() => runtime.propose(ann, { ...looser, baseRevision: 9 }), { message: /changed since/ });
  runtime.propose(ann, looser);
  const { id, changes } = runtime.proposed(ann, artifact)!;
  assert.deepEqual(changes, [{ collection: name, action: "delete", groups: ["viewer"] }]);
  assert.equal(runtime.decide(ann, artifact, "another", true), false);

  // A record that the new version cannot hold.
  runtime.propose(ann, next((d) => Object.assign(d.collections[name], { schema: { type: "object", properties: {} }, access: looser.description.collections[name].access })));
  const opened = runtime.open(ann, artifact);
  call(runtime, opened, "storage/create", { collection: name, data: { n: 1 } });
  assert.throws(() => runtime.decide(ann, artifact, runtime.proposed(ann, artifact)!.id, true), { message: /does not fit/ });
  assert.equal(call(runtime, ann, "artifacts/get", { artifact }).revision, 1);
  assert.equal(runtime.decide(ann, artifact, id, true), false, "replaced by the newer one");

  // Any other update makes it out of date.
  call(runtime, ann, "artifacts/update", { artifact, baseRevision: 1, description, files });
  assert.equal(runtime.proposed(ann, artifact), undefined);
  runtime.propose(ann, { ...looser, baseRevision: 2 });
  call(runtime, ann, "artifacts/delete", { artifact, baseRevision: 2 });
  runtime.close();
});
