// The SDK against the reference runtime, and against a runtime that misbehaves.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Description } from "@aap/interface";
import { Runtime } from "@aap/runtime-sqlite";
import { ArtifactError, connect, newKey, type Options } from "../src/index.ts";

const access = { read: ["viewer"], create: ["viewer"], update: ["viewer"], delete: ["viewer"] };
const description = {
  aap: "0.1", id: "test", name: "Test", version: "1", entry: "index.html",
  collections: {
    notes: { schema: { type: "object", properties: { text: { type: "string" }, n: { type: "integer" } }, required: ["text"] }, unique: ["text"], access },
    other: { schema: { type: "object", properties: {} }, access },
  },
} as unknown as Description;
type Note = { text: string; n?: number };

const runtimes: Runtime[] = [];
after(() => runtimes.forEach((r) => r.close()));

/** One artifact, open on as many pages as the test wants. */
function start(watch = true) {
  const inboxes = new Map<string, (message: any) => void>();
  const runtime = new Runtime({ localAccount: "Ann", watch, notify: (session, message) => void setImmediate(() => inboxes.get(session)?.(message)) });
  runtimes.push(runtime);
  const owner = runtime.signInLocally();
  const installed = runtime.handle(owner, { jsonrpc: "2.0", id: 1, method: "artifacts/install", params: { description, files: [{ path: "index.html", text: "" }] } }) as any;
  assert.ok(installed.result, JSON.stringify(installed));
  /** `lose` can drop an answer after the runtime did the work. */
  const page = (options: Options = {}, lose: (message: any) => boolean = () => false) => {
    const sent: any[] = [];
    const session = runtime.open(owner, installed.result.artifact);
    const artifact = connect({
      transport: {
        send(message) {
          sent.push(message);
          const answer = runtime.handle(session, structuredClone(message));
          if (!lose(message)) setImmediate(() => inboxes.get(session)!(answer));
        },
        receive: (listener) => void inboxes.set(session, listener),
      },
      ...options,
    });
    return { artifact, notes: artifact.collection<Note>("notes"), sent };
  };
  return page;
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), "waited too long");
};
const unexpected = (error: unknown) => assert.fail(String(error));

test("records can be created, read, changed and deleted", async () => {
  const { artifact, notes } = start()();
  const { user, role } = await artifact.me();
  assert.deepEqual([user!.name, role], ["Ann", "owner"]);
  const made = await notes.create({ text: "a", n: 1 });
  assert.deepEqual([made.version, made.author, made.data], [1, user!.id, { text: "a", n: 1 }]);
  const changed = await notes.update(made, { text: "b", n: null });
  assert.deepEqual([changed.version, changed.data], [2, { text: "b" }]);
  assert.deepEqual(await notes.get(made.id), changed);
  await notes.delete(changed);
  await assert.rejects(notes.get(made.id), { name: "ArtifactError", code: "not_found" });
});

test("errors carry what the page needs to recover", async () => {
  const { notes } = start()();
  const first = await notes.create({ text: "a" });
  const second = await notes.update(first, { text: "b" });
  await assert.rejects(notes.update(first, { text: "c" }), (e) => {
    assert.ok(e instanceof ArtifactError);
    assert.equal(e.code, "conflict");
    assert.deepEqual(e.latest, second);
    return true;
  });
  await assert.rejects(notes.delete(first), { code: "conflict" });
  await assert.rejects(notes.create({ text: "b" }), { code: "duplicate", fields: ["text"] });
  await assert.rejects(notes.create({ text: 5 } as any), (e: any) => e.code === "invalid_record" && e.problems.length === 1);
});

test("list follows pages, up to a limit", async () => {
  const { notes } = start()();
  for (let n = 0; n < 230; n++) await notes.create({ text: `t${n}`, n });
  const all = await notes.list({ orderBy: { field: "n", direction: "desc" } });
  assert.deepEqual(all.records.map((r) => r.data.n), Array.from({ length: 230 }, (_, i) => 229 - i));
  assert.equal(all.more, false);
  const some = await notes.list({ max: 150 });
  assert.deepEqual([some.records.length, some.more], [150, true]);
  assert.deepEqual((await notes.list({ max: 230 })).more, false);
  assert.deepEqual((await notes.list({ where: { n: 7 } })).records.map((r) => r.data.text), ["t7"]);
});

test("a lost answer does not save a record twice", async () => {
  let lost = 0;
  const { notes, sent } = start()({ timeout: 20 }, (m) => m.method === "storage/create" && lost++ < 2);
  await notes.create({ text: "once" });
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((m) => m.params.retryKey)).size, 1);
  assert.equal((await notes.list()).records.length, 1);
});

test("after giving up, the same key can be used again", async () => {
  let down = true;
  const { notes, sent } = start()({ timeout: 10 }, (m) => down && m.method === "storage/create");
  const retryKey = newKey();
  await assert.rejects(notes.create({ text: "once" }, { retryKey }), { code: "no_answer" });
  assert.equal(sent.length, 3);
  down = false;
  assert.equal((await notes.create({ text: "once" }, { retryKey })).version, 1);
  assert.equal((await notes.list()).records.length, 1);
});

test("a batch saves everything or nothing, and a lost answer does not save it twice", async () => {
  let lost = 0;
  const { artifact, notes, sent } = start()({ timeout: 20 }, (m) => m.method === "storage/batch" && lost++ < 2);
  const old = await notes.create({ text: "old" });
  const [made, changed] = await artifact.batch([
    { action: "create", collection: "notes", data: { text: "new" } }, { action: "update", collection: "notes", id: old.id, version: 1, changes: { n: 1 } },
  ]);
  assert.deepEqual([made!.data, changed!.version, changed!.data], [{ text: "new" }, 2, { text: "old", n: 1 }]);
  assert.equal(sent.filter((m) => m.method === "storage/batch").length, 3);
  await assert.rejects(artifact.batch([{ action: "delete", collection: "notes", id: old.id, version: 2 }, { action: "create", collection: "notes", data: { text: "new" } }]), { code: "duplicate", index: 1 });
  assert.equal((await notes.list()).records.length, 2);
});

test("updates and deletes are never repeated by themselves", async () => {
  let silent = false;
  const { notes, sent } = start()({ timeout: 10 }, () => silent);
  const note = await notes.create({ text: "a" });
  silent = true;
  sent.length = 0;
  await assert.rejects(notes.update(note, { text: "b" }), { code: "no_answer" });
  await assert.rejects(notes.delete(note), { code: "no_answer" });
  assert.equal(sent.length, 2);
});

test("names are asked for once, in groups of 100", async () => {
  const { artifact, sent } = start()();
  const id = (await artifact.me()).user!.id;
  sent.length = 0;
  assert.deepEqual([...(await artifact.names([id, id]))], [[id, "Ann"]]);
  assert.deepEqual([...(await artifact.names([id]))], [[id, "Ann"]]);
  assert.equal(sent.length, 1);
  assert.equal((await artifact.names(Array.from({ length: 150 }, (_, i) => `nobody-${i}`))).size, 0);
  assert.equal(sent.length, 3);
});

for (const watch of [true, false]) {
  test(`live shows changes from another page, ${watch ? "when told" : "by asking again"}`, async () => {
    const page = start(watch);
    const [here, there] = [page({ pollEvery: 20 }), page()];
    let shown: string[] | undefined;
    const live = here.artifact.live(["notes"], async () => (shown = (await here.notes.list()).records.map((r) => r.data.text)), unexpected);
    await until(() => shown?.length === 0);
    await there.notes.create({ text: "hello" });
    await until(() => shown?.[0] === "hello");
    live.stop();
    await there.notes.create({ text: "more" });
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(shown, ["hello"], "nothing after stop");
  });
}

test("live runs one load at a time, and one more for changes that arrive meanwhile", async () => {
  const { artifact } = start()();
  let runs = 0, active = 0;
  const live = artifact.live(["notes"], async () => {
    assert.equal(++active, 1);
    runs++;
    await new Promise((r) => setTimeout(r, 20));
    active--;
  }, unexpected);
  await until(() => active === 1);
  await Promise.all([live.refresh(), live.refresh(), live.refresh()]);
  assert.equal(runs, 2);
  live.stop();
});

test("live reports errors, and works again afterwards", async () => {
  const { artifact, notes } = start()();
  const errors: any[] = [];
  let broken = true, good = 0;
  const live = artifact.live(["notes"], () => {
    if (broken) throw new Error("broken");
    good++;
  }, (e) => errors.push(e));
  await until(() => errors.length === 1);
  await assert.rejects(live.refresh(), /broken/);
  assert.equal(errors.length, 1, "a refresh gives its error to whoever asked for it");
  broken = false;
  await notes.create({ text: "a" });
  await until(() => good === 1);
  live.stop();

  const wrong: any[] = [];
  artifact.live(["typo"], () => {}, (e) => wrong.push(e)).stop();
  await until(() => wrong.length === 1);
  assert.equal(wrong[0].code, "not_found");
});

test("two connections do not take each other's answers", async () => {
  const listeners: ((m: any) => void)[] = [];
  const sent: any[] = [];
  const transport = { send: (m: object) => void sent.push(m), receive: (l: (m: any) => void) => void listeners.push(l) };
  const [a, b] = [connect({ transport }), connect({ transport })];
  const both = Promise.all([a.me(), b.me()]);
  for (const [i, m] of [...sent].entries()) for (const l of listeners) l({ jsonrpc: "2.0", id: m.id, result: i });
  assert.deepEqual(await both, [0, 1]);
});

test("a page that was opened without a runtime says so at once", async () => {
  const page = globalThis as any;
  page.window = { parent: null };
  page.window.parent = page.window;
  try {
    await assert.rejects(connect().me(), { code: "no_runtime" });
  } finally {
    delete page.window;
  }
});
