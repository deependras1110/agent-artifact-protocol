import assert from "node:assert/strict";
import type { Collection, FieldType, StoredRecord } from "@aap/interface";
import { CallError } from "../harness.ts";
import { fails, HIDDEN, matches, notes, object, OPEN, OWN, setup, test } from "../kit.ts";

const ids = (records: StoredRecord[]) => records.map((r) => r.id);
const byCodePoint = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const settle = async (calls: Promise<unknown>[]) => {
  const results = await Promise.allSettled(calls);
  const codes = results.flatMap((r) => {
    if (r.status === "fulfilled") return [];
    if (!(r.reason instanceof CallError)) throw r.reason;
    return [r.reason.data];
  });
  return { ok: results.length - codes.length, errors: codes };
};

// ---- What the runtime records ----

test("the runtime sets author, times, version and ID", ["STO-1", "STO-3", "STO-4"], async (h) => {
  const s = await setup(h);
  const before = Date.now() - 300_000; // allows for a clock that is up to five minutes off
  const created = await s.asContributor.create({ text: "a" });
  matches("record", created);
  assert.deepEqual([created.version, created.author, created.updatedBy, created.data], [1, s.contributor.id, s.contributor.id, { text: "a" }]);
  assert.equal(created.updatedAt, created.createdAt);
  assert.ok(Date.parse(created.createdAt) > before && Date.parse(created.createdAt) < Date.now() + 300_000);
  await new Promise((r) => setTimeout(r, 5));
  const updated = await s.asOwner.update(created, { text: "b" });
  matches("record", updated);
  assert.deepEqual([updated.version, updated.author, updated.updatedBy, updated.createdAt], [2, s.contributor.id, s.owner.id, created.createdAt]);
  assert.ok(updated.updatedAt > created.updatedAt);
  assert.equal((await s.asOwner.update(updated, {})).version, 3);
  assert.deepEqual((await s.asViewer.get(created.id)).author, s.contributor.id);
});

test("artifact code cannot supply what the runtime records", ["STO-1", "SES-4"], async (h) => {
  const s = await setup(h);
  const record = await s.asContributor.create({ text: "a" });
  for (const fake of [{ author: s.owner.id }, { createdAt: "2020-01-01T00:00:00.000Z" }, { updatedBy: s.owner.id }, { updatedAt: "2020-01-01T00:00:00.000Z" }]) {
    await fails(s.asContributor.call("storage/create", { collection: "notes", data: {}, ...fake } as any), "invalid_params");
    await fails(s.asContributor.call("storage/create", { collection: "notes", data: fake as any }), "invalid_record");
    await fails(s.asContributor.call("storage/update", { collection: "notes", id: record.id, version: 1, changes: {}, ...fake } as any), "invalid_params");
  }
  await fails(s.asContributor.call("storage/create", { collection: "notes", data: {}, id: "mine", version: 9 } as any), "invalid_params");
  assert.deepEqual(await s.asContributor.list(), [record]);
});

test("record IDs are unique and not used again", ["STO-2"], async (h) => {
  const s = await setup(h, { notes: notes()["notes"]!, more: notes()["notes"]! });
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const record = await s.asContributor.create({ n: i }, i % 2 ? "notes" : "more");
    assert.ok(!seen.has(record.id));
    seen.add(record.id);
    await s.asContributor.delete(record, i % 2 ? "notes" : "more");
  }
});

// ---- Valid data ----

const text: FieldType = { type: "string" };
const rich: Record<string, Collection> = {
  things: {
    access: OPEN,
    schema: object({
      s: { type: "string", minLength: 1, maxLength: 3 }, e: { type: "string", enum: ["a", "b"] }, i: { type: "integer", minimum: 0 }, n: { type: "number", maximum: 10 },
      b: { type: "boolean" }, l: { type: "array", minItems: 1, maxItems: 2, items: { type: "integer" } },
      o: object({ inner: text, constructor: text }, ["inner"]), constructor: text,
    }, ["s"]),
  },
};

test("keeps valid data exactly", ["STO-5"], async (h) => {
  const s = await setup(h, rich);
  for (const data of [
    { s: "a" }, { s: "😀😀😀" }, { s: "\n\"\\" }, { s: "é", e: "b", i: 0, n: -1.5e-7, b: false, l: [1, 2], o: { inner: "" } }, { s: "x", i: 9007199254740991, n: 0.1 },
    { s: "x", constructor: "own field", o: { inner: "y", constructor: "z" } },
  ]) {
    const { id } = await s.asContributor.create(data, "things");
    assert.deepEqual((await s.asContributor.get(id, "things")).data, data);
  }
});

test("refuses data that does not match the schema, and saves nothing", ["STO-5"], async (h) => {
  const s = await setup(h, rich);
  const kept = await s.asContributor.create({ s: "ok", l: [1], o: { inner: "x" } }, "things");
  const bad = [
    { s: "" }, { s: "four" }, { s: 1 }, { s: "a", e: "c" }, { s: "a", i: 1.5 }, { s: "a", i: -1 }, { s: "a", n: 11 }, { s: "a", n: "1" }, { s: "a", b: 0 },
    { s: "a", l: [] }, { s: "a", l: [1, 2, 3] }, { s: "a", l: ["1"] }, { s: "a", o: {} }, { s: "a", o: { inner: "x", extra: 1 } }, { s: "a", extra: 1 }, { s: "a", $x: 1 },
  ];
  for (const data of bad) {
    const { problems } = await fails(s.asContributor.create(data, "things"), "invalid_record");
    assert.ok(problems?.length && problems.every((p) => typeof p.path === "string" && p.message));
    // As a change, `o: {}` means "change nothing inside o", which is fine.
    if (JSON.stringify(data) !== '{"s":"a","o":{}}') await fails(s.asContributor.update(kept, data, "things"), "invalid_record");
  }
  await fails(s.asContributor.create({}, "things"), "invalid_record");
  await fails(s.asContributor.update(kept, { s: null }, "things"), "invalid_record");
  assert.deepEqual(await s.asContributor.list({}, "things"), [kept]);
});

test("refuses null, U+0000 and broken Unicode", ["STO-6"], async (h) => {
  const s = await setup(h, { notes: { access: OPEN, schema: object({ text: { type: "string" }, l: { type: "array", items: { type: "string" } } }) } });
  const kept = await s.asContributor.create({ text: "ok" });
  for (const text of ["a\u0000b", "\ud800", "x\udc00y"]) {
    await fails(s.asContributor.create({ text }), "invalid_record");
    await fails(s.asContributor.create({ l: ["fine", text] }), "invalid_record");
    await fails(s.asContributor.update(kept, { text }), "invalid_record");
  }
  await fails(s.asContributor.create({ text: null }), "invalid_record");
  await fails(s.asContributor.create({ l: [null] }), "invalid_record");
  assert.deepEqual((await s.asContributor.create({ text: "😀" })).data, { text: "😀" });
});

test("refuses integers that cannot be stored exactly", ["STO-7"], async (h) => {
  const s = await setup(h);
  for (const i of [9007199254740991, -9007199254740991]) assert.equal((await s.asContributor.create({ i })).data["i"], i);
  for (const i of [9007199254740992, -9007199254740992, 1e300]) await fails(s.asContributor.create({ i }), "invalid_record");
});

test("accepts a record of 100,000 bytes", ["STO-8"], async (h) => {
  const s = await setup(h);
  const size = 100_000 - Buffer.byteLength(JSON.stringify({ text: "" }));
  const { id } = await s.asContributor.create({ text: "x".repeat(size) });
  assert.equal(((await s.asContributor.get(id)).data["text"] as string).length, size);
  const larger = await s.asContributor.create({ text: "é".repeat(2_000_000) }).catch((e) => e);
  if (larger instanceof CallError) assert.equal(larger.data.code, "limit_exceeded");
  else if (larger instanceof Error) throw larger;
});

test("holds 10,000 records in a collection", ["STO-9", "STO-17"], async (h) => {
  const s = await setup(h);
  for (let i = 0; i < 10_000; i += 500) await Promise.all(Array.from({ length: 500 }, (_, k) => s.asContributor.create({ n: (i + k) % 97 })));
  const all = await s.asContributor.listAll({ limit: 100, orderBy: { field: "n" } });
  assert.equal(new Set(ids(all)).size, 10_000);
  assert.equal(all.length, 10_000);
});

test("a collection that is not in the description is not found", ["STO-10"], async (h) => {
  const s = await setup(h);
  for (const collection of ["other", "constructor", "__proto__", ""]) {
    await fails(s.asOwner.create({}, collection), "not_found");
    await fails(s.asOwner.list({}, collection), "not_found");
    await fails(s.asOwner.get("x", collection), "not_found");
    await fails(s.asOwner.update({ id: "x", version: 1 }, {}, collection), "not_found");
    await fails(s.asOwner.delete({ id: "x", version: 1 }, collection), "not_found");
  }
});

// ---- Reading ----

test("a hidden record looks as if it does not exist", ["STO-11", "STO-23"], async (h) => {
  const s = await setup(h, notes(HIDDEN));
  const record = await s.asContributor.create({ text: "private" });
  for (const opened of [s.asOwner, s.asViewer]) {
    assert.deepEqual(await fails(opened.get(record.id), "not_found"), await fails(opened.get("no-such-record"), "not_found"));
    for (const version of [1, 5]) {
      await fails(opened.update({ id: record.id, version }, { text: "x" }), "not_found");
      await fails(opened.delete({ id: record.id, version }), "not_found");
    }
  }
  assert.deepEqual(await s.asContributor.get(record.id), record);
});

test("a record is only found in its own collection", ["STO-11"], async (h) => {
  const s = await setup(h, { ...notes(HIDDEN), open: notes()["notes"]! });
  const record = await s.asContributor.create({ text: "private" });
  for (const opened of [s.asOwner, s.asContributor]) await fails(opened.get(record.id, "open"), "not_found");
  await fails(s.asContributor.update(record, {}, "open"), "not_found");
  await fails(s.asContributor.delete(record, "open"), "not_found");
});

test("lists only readable records, with full pages", ["STO-12"], async (h) => {
  const s = await setup(h, notes(HIDDEN));
  const mine = [];
  for (let i = 0; i < 4; i++) {
    await s.asOwner.create({ n: i });
    mine.push(await s.asContributor.create({ n: i }));
  }
  assert.deepEqual(await s.asContributor.listAll({ limit: 3 }), mine);
  assert.deepEqual(await s.asContributor.list({ where: { $author: s.owner.id } }), []);
  assert.deepEqual(await s.asViewer.list(), []);
});

test("filters by equal values and by range", ["STO-13"], async (h) => {
  const s = await setup(h);
  const rows = [{ text: "a", n: 1, done: true }, { text: "a", n: 2, done: false }, { text: "b", n: 2.5 }, { text: "A", n: 10 }, { n: 3 }, { text: "a" }];
  for (const row of rows) await s.asContributor.create(row);
  await s.asOwner.create({ text: "a", n: 1 });
  const found = async (params: any) => (await s.asViewer.listAll({ limit: 2, ...params })).map((r) => r.data);
  assert.deepEqual(await found({ where: { text: "a", $author: s.contributor.id } }), [rows[0], rows[1], rows[5]]);
  assert.deepEqual(await found({ where: { done: false } }), [rows[1]]);
  assert.deepEqual(await found({ where: { done: true, n: 1 } }), [rows[0]]);
  assert.deepEqual(await found({ where: { text: "' or 1=1 --" } }), []);
  const orderBy = { field: "n" };
  assert.deepEqual(await found({ orderBy, range: { gte: 2, lt: 10 } }), [rows[1], rows[2], rows[4]]);
  assert.deepEqual(await found({ orderBy: { field: "n", direction: "desc" }, range: { gt: 2, lte: 10 } }), [rows[3], rows[4], rows[2]]);
  assert.deepEqual(await found({ orderBy: { field: "text" }, range: { gte: "a" }, where: { n: 2.5 } }), [rows[2]]);
  const [first, second] = await s.asViewer.list();
  assert.ok((await s.asViewer.list({ range: { gt: second!.createdAt } })).every((r) => r.id !== first!.id && r.createdAt > second!.createdAt));
});

test("sorts the same way everywhere", ["STO-14", "STO-15", "STO-16"], async (h) => {
  const s = await setup(h);
  for (const text of ["b", "a", "B", "é", "Z", "😀", "\uFFFD", "a", "a", "", "10", "9"]) await s.asContributor.create({ text });
  for (const n of [10, 9, -1, 2.5, 10, 0, 1e21]) await s.asContributor.create({ n });
  for (const field of ["text", "n"] as const) {
    for (const direction of ["asc", "desc"] as const) {
      const all = await s.asViewer.list({ limit: 100 });
      const expected = all.sort((x, y) => {
        const [a, b] = [x.data[field], y.data[field]];
        if ((a === undefined) !== (b === undefined)) return a === undefined ? 1 : -1;
        const order = a === undefined ? 0 : typeof a === "number" ? a - (b as number) : byCodePoint(a as string, b as string);
        return (direction === "asc" ? order : -order) || byCodePoint(x.id, y.id);
      });
      for (const limit of [1, 2, 5, 100]) assert.deepEqual(ids(await s.asViewer.listAll({ orderBy: { field, direction }, limit })), ids(expected), `${field} ${direction} in pages of ${limit}`);
    }
  }
});

test("sorts by time, oldest first unless asked otherwise", ["STO-14", "STO-16"], async (h) => {
  const s = await setup(h);
  for (let i = 0; i < 6; i++) await s.asContributor.create({ n: i });
  const all = await s.asViewer.list();
  assert.deepEqual(all, [...all].sort((a, b) => byCodePoint(a.createdAt, b.createdAt) || byCodePoint(a.id, b.id)));
  await new Promise((r) => setTimeout(r, 5));
  await s.asContributor.update(all[2]!, { n: 99 });
  assert.equal((await s.asViewer.list({ orderBy: { field: "$updatedAt", direction: "desc" } }))[0]!.data["n"], 99);
  assert.equal((await s.asViewer.list({ orderBy: { field: "$createdAt", direction: "desc" } })).at(-1)!.createdAt, all[0]!.createdAt);
});

test("pages return each record once, while other records change", ["STO-17"], async (h) => {
  const s = await setup(h);
  for (let i = 0; i < 9; i++) await s.asContributor.create({ n: i, text: "x" });
  const params = { collection: "notes", where: { text: "x" }, orderBy: { field: "n" }, limit: 4 } as const;
  const one = await s.asViewer.call("storage/list", params);
  const gone = await s.asContributor.create({ n: 1.5, text: "y" });
  await s.asContributor.delete(gone);
  await s.asContributor.create({ n: 5.5, text: "y" });
  const two = await s.asViewer.call("storage/list", { ...params, cursor: one.nextCursor });
  const three = await s.asViewer.call("storage/list", { ...params, cursor: two.nextCursor });
  assert.deepEqual([one, two, three].flatMap((p) => p.records.map((r) => r.data["n"])), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(three.nextCursor, undefined);
  for (const change of [{ where: {} }, { orderBy: { field: "text" } }, { orderBy: { field: "n", direction: "desc" as const } }, { range: { gt: 1 } }]) {
    await fails(s.asViewer.call("storage/list", { ...params, ...change, cursor: one.nextCursor }), "invalid_params");
  }
});

test("a page has 50 records by default", ["STO-17"], async (h) => {
  const s = await setup(h);
  await Promise.all(Array.from({ length: 51 }, () => s.asContributor.create({})));
  assert.equal((await s.asViewer.list()).length, 50);
  assert.equal((await s.asViewer.listAll()).length, 51);
});

// ---- Writing ----

test("sending a create again does not make a second record", ["STO-18"], async (h) => {
  const s = await setup(h, { ...notes(), more: notes()["notes"]! });
  const answers = await Promise.all(Array.from({ length: 10 }, () => s.asContributor.create({ text: "once" }, "notes", "key")));
  assert.equal(new Set(ids(answers)).size, 1);
  assert.equal((await s.asContributor.list()).length, 1);
  const now = await s.asOwner.update(answers[0]!, { text: "edited" });
  assert.deepEqual(await s.asContributor.create({ text: "once" }, "notes", "key"), now, "returns the record as it is now");
  assert.notEqual((await s.asOwner.create({ text: "other person" }, "notes", "key")).id, now.id);
  assert.notEqual((await s.asContributor.create({ text: "other collection" }, "more", "key")).id, now.id);
  assert.notEqual((await s.asContributor.create({ text: "other key" }, "notes", "key2")).id, now.id);
  await s.asContributor.delete(now);
  assert.equal((await s.asContributor.create({ text: "after delete" }, "notes", "key")).data["text"], "after delete");
});

test("enforces one record per person", ["STO-19"], async (h) => {
  const votes = { votes: { schema: object({ poll: { type: "string" }, choice: { type: "string" } }, ["poll"]), unique: ["$author", "poll"], access: HIDDEN } };
  const s = await setup(h, votes);
  const { ok, errors } = await settle(Array.from({ length: 10 }, (_, i) => s.asContributor.create({ poll: "p1", choice: `${i}` }, "votes")));
  assert.equal(ok, 1);
  assert.ok(errors.every((e) => e.code === "duplicate" && JSON.stringify(e.fields) === JSON.stringify(["$author", "poll"])));
  await s.asOwner.create({ poll: "p1" }, "votes");
  const second = await s.asContributor.create({ poll: "p2" }, "votes");
  await fails(s.asContributor.update(second, { poll: "p1" }, "votes"), "duplicate");
  assert.deepEqual(await s.asContributor.get(second.id, "votes"), second);
  await s.asContributor.update(second, { choice: "still fine" }, "votes");
});

test("unique tells different values and types apart", ["STO-19"], async (h) => {
  const s = await setup(h, { pairs: { schema: object({ a: { type: "string" }, b: { type: "string" }, i: { type: "integer" } }, ["a", "b", "i"]), unique: ["a", "b", "i"], access: OPEN } });
  const first = await s.asContributor.create({ a: "x", b: "yz", i: 1 }, "pairs");
  for (const data of [{ a: "xy", b: "z", i: 1 }, { a: "x\",\"y", b: "z", i: 1 }, { a: "X", b: "yz", i: 1 }, { a: "x", b: "yz", i: 11 }]) await s.asContributor.create(data, "pairs");
  await fails(s.asOwner.create({ a: "x", b: "yz", i: 1 }, "pairs"), "duplicate");
  await s.asContributor.delete(first, "pairs");
  await s.asOwner.create({ a: "x", b: "yz", i: 1 }, "pairs");
});

test("an update changes only the fields that it names", ["STO-20"], async (h) => {
  const s = await setup(h, { notes: { access: OPEN, schema: object({ text: { type: "string" }, dueDate: { type: "string" }, l: { type: "array", items: { type: "integer" } }, o: object({ a: { type: "string" }, b: { type: "string" } }) }) } });
  let record = await s.asContributor.create({ text: "a", dueDate: "2027-01-01", l: [1, 2], o: { a: "1", b: "2" } });
  record = await s.asOwner.update(record, { text: "b" });
  assert.deepEqual(record.data, { text: "b", dueDate: "2027-01-01", l: [1, 2], o: { a: "1", b: "2" } });
  record = await s.asOwner.update(record, { o: { a: null }, l: [3], dueDate: null });
  assert.deepEqual(record.data, { text: "b", l: [3], o: { b: "2" } });
  assert.deepEqual(await s.asOwner.get(record.id), record);
});

test("an update cannot reach outside the data", ["STO-20", "STO-1"], async (h) => {
  const s = await setup(h);
  const record = await s.asContributor.create({ text: "a" });
  const changes = JSON.parse('{"__proto__":{"polluted":true}}');
  await fails(s.asContributor.update(record, changes), "invalid_record");
  assert.deepEqual((await s.asContributor.create({ text: "b" })).data, { text: "b" });
});

test("an update based on an old version is refused with the latest record", ["STO-21"], async (h) => {
  const s = await setup(h);
  const first = await s.asContributor.create({ text: "1" });
  const second = await s.asOwner.update(first, { text: "2" });
  for (const version of [1, 3, 0, 99]) {
    const { latest } = await fails(s.asContributor.update({ id: first.id, version }, { n: 5 }), "conflict");
    assert.deepEqual(latest, second);
  }
  await fails(s.asContributor.update(first, { text: 5 }), "conflict");
  assert.deepEqual(await s.asContributor.get(first.id), second);
});

test("of many updates at once, exactly one succeeds", ["STO-21"], async (h) => {
  const s = await setup(h);
  const record = await s.asContributor.create({ n: 0 });
  const { ok, errors } = await settle(Array.from({ length: 20 }, (_, i) => (i % 2 ? s.asOwner : s.asContributor).update(record, { n: i })));
  assert.deepEqual([ok, errors.length], [1, 19]);
  assert.ok(errors.every((e) => e.code === "conflict" && (e.latest as StoredRecord).version === 2));
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (;;) {
      const now = await s.asOwner.get(record.id);
      const result = await settle([s.asOwner.update(now, { i: ((now.data["i"] as number) ?? 0) + 1 })]);
      if (result.ok) return;
    }
  }));
  assert.equal((await s.asOwner.get(record.id)).data["i"], 10, "no change was lost");
});

test("a delete checks the version, and removes the record", ["STO-22"], async (h) => {
  const s = await setup(h);
  const first = await s.asContributor.create({ text: "1" });
  const second = await s.asOwner.update(first, { text: "2" });
  assert.deepEqual((await fails(s.asContributor.delete(first), "conflict")).latest, second);
  await s.asContributor.delete(second);
  await fails(s.asContributor.get(first.id), "not_found");
  await fails(s.asContributor.update(second, {}), "not_found");
  await fails(s.asContributor.delete(second), "not_found");
  assert.deepEqual(await s.asContributor.list(), []);
  assert.deepEqual((await s.owner.call("export/all", { artifact: s.artifact })).records["notes"] ?? [], []);
});

test("permission is checked before the version", ["STO-23"], async (h) => {
  const s = await setup(h, notes(OWN));
  const record = await s.asContributor.create({ text: "mine" });
  for (const version of [1, 9]) {
    for (const opened of [s.asOwner, s.asViewer]) {
      const refused = await fails(opened.update({ id: record.id, version }, {}), "forbidden");
      assert.equal(refused.latest, undefined);
      await fails(opened.delete({ id: record.id, version }), "forbidden");
    }
  }
});

// ---- Watch ----

const wait = async (ready: () => boolean) => {
  for (let i = 0; i < 100 && !ready(); i++) await new Promise((r) => setTimeout(r, 20));
};

test("watch says when a readable record changes, and nothing else", ["STO-25", "STO-26", "STO-27"], async (h) => {
  const s = await setup(h, { ...notes(), secret: { ...notes(HIDDEN)["notes"]! } });
  for (const collection of ["notes", "secret"]) await s.asViewer.call("storage/watch", { collection });
  const seen = () => h.notifications.filter((n) => n.session === s.asViewer.session);
  await s.asContributor.create({ text: "hidden" }, "secret");
  let record = await s.asContributor.create({ text: "a" });
  await wait(() => seen().length > 0);
  assert.deepEqual(seen().at(-1)?.message, { jsonrpc: "2.0", method: "storage/changed", params: { collection: "notes" } });
  let count = seen().length;
  record = await s.asContributor.update(record, { text: "b" });
  await wait(() => seen().length > count);
  assert.ok(seen().length > count, "told about an update");
  count = seen().length;
  await s.asContributor.delete(record);
  await wait(() => seen().length > count);
  assert.ok(seen().length > count, "told about a delete");
  assert.ok(seen().every((n) => n.message.params.collection === "notes"), "not told about hidden records");
  await s.owner.call("sharing/revoke", { artifact: s.artifact, user: s.viewer.id });
  count = seen().length;
  await s.asContributor.create({ text: "after leaving" });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(seen().length, count, "not told anything after losing access");
}, { onlyWith: "storage.watch" });

test("without the feature, watch is refused", ["STO-24"], async (h) => {
  const s = await setup(h);
  await fails(s.asViewer.call("storage/watch", { collection: "notes" }), "unsupported");
}, { onlyWithout: "storage.watch" });
