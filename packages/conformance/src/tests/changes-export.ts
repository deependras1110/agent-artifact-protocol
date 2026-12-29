import assert from "node:assert/strict";
import type { ArtifactFile, Collection, Description } from "@aap/interface";
import { type Setup, describe, fails, FILES, HIDDEN, matches, notes, object, OPEN, OWN, setup, test } from "../kit.ts";

const update = (s: Setup, description: Description, baseRevision = 1, approve?: any) =>
  s.owner.call("artifacts/update", { artifact: s.artifact, baseRevision, description, files: FILES, ...(approve ? { approve } : {}) });
const snapshot = async (s: Setup) => ({ ...(await s.owner.call("export/all", { artifact: s.artifact })), exportedAt: "" });
const collection = (schema: Collection["schema"], more: Partial<Collection> = {}) => ({ notes: { schema, access: OPEN, ...more } });

// ---- Changing the code ----

test("new code based on an old revision is refused", ["CHG-1"], async (h) => {
  const s = await setup(h);
  const next = describe(notes(), { version: "2" });
  assert.equal((await update(s, next)).revision, 2);
  for (const base of [1, 3]) {
    const { latest } = await fails(update(s, describe(notes(), { version: "other" }), base), "conflict");
    assert.deepEqual(latest, { revision: 2, description: next });
  }
});

test("new code that does not fit the stored records is refused, and changes nothing", ["CHG-2", "CHG-3"], async (h) => {
  const s = await setup(h, collection(object({ text: { type: "string" }, n: { type: "integer" } }, ["text"])));
  await s.asContributor.create({ text: "same", n: 1 });
  await s.asOwner.create({ text: "same" });
  const before = await snapshot(s);
  const text = { type: "string" } as const, n = { type: "integer" } as const;
  const bad: Record<string, Description> = {
    "removes a field in use": describe(collection(object({ text }))),
    "changes a type": describe(collection(object({ text, n: { type: "string" } }))),
    "requires a field that is missing": describe(collection(object({ text, n }, ["n"]))),
    "tightens a limit": describe(collection(object({ text: { type: "string", maxLength: 3 }, n }))),
    "adds a unique rule that is already broken": describe(collection(object({ text, n }, ["text"]), { unique: ["text"] })),
    "removes a collection in use": describe(),
  };
  for (const [why, description] of Object.entries(bad)) {
    const { problems } = await fails(update(s, { ...description, version: "2" }), "incompatible");
    assert.ok(problems?.length, why);
    assert.deepEqual(await snapshot(s), before, why);
  }
});

test("new code that fits keeps every record as it was", ["CHG-4", "STO-20"], async (h) => {
  const s = await setup(h, { ...collection(object({ text: { type: "string", maxLength: 5 }, unused: { type: "string" } }, ["text"])), empty: notes()["notes"]! });
  const record = await s.asContributor.create({ text: "a" });
  await s.asOwner.create({ text: "b" });
  const before = await s.asViewer.list();
  const description = describe({
    ...collection(object({ text: { type: "string", maxLength: 1, deprecated: true }, dueDate: { type: "string" } }, ["text"]), { unique: ["text"] }),
    extra: notes()["notes"]!,
  });
  await update(s, description);
  assert.deepEqual(await s.asViewer.list(), before);
  await fails(s.asOwner.create({ text: "a" }), "duplicate");
  // A page that still runs the old code edits a record that has a new field.
  const withDate = await s.asOwner.update(record, { dueDate: "2027-01-01" });
  assert.deepEqual((await s.asContributor.update(withDate, { text: "c" })).data, { text: "c", dueDate: "2027-01-01" });
});

test("an update keeps the artifact's id", ["CHG-5"], async (h) => {
  const s = await setup(h);
  await fails(update(s, describe(notes(), { id: "another-artifact" })), "incompatible");
});

test("looser access needs the owner to approve exactly that", ["CHG-6", "CHG-3"], async (h) => {
  const s = await setup(h, notes(HIDDEN));
  await s.asContributor.create({ text: "private" });
  const before = await snapshot(s);
  const looser = describe(notes({ ...HIDDEN, read: ["viewer"], delete: ["author", "owner"] }), { version: "2" });
  const { changes } = await fails(update(s, looser), "approval_required");
  const read = { collection: "notes", action: "read", groups: ["viewer"] }, remove = { collection: "notes", action: "delete", groups: ["owner"] };
  assert.deepEqual([...changes!].sort((a, b) => a.action.localeCompare(b.action)), [remove, read]);
  for (const approve of [[], [read], [remove], [read, remove, { collection: "notes", action: "create", groups: ["viewer"] }], [remove, { ...read, groups: ["contributor"] }]]) {
    await fails(update(s, looser, 1, approve), "approval_required");
  }
  assert.deepEqual(await snapshot(s), before);
  assert.deepEqual(await s.asViewer.list(), []);
  await update(s, looser, 1, [remove, read]);
  assert.equal((await s.asViewer.list()).length, 1);
});

test("same or tighter access needs no approval", ["CHG-6"], async (h) => {
  const s = await setup(h, notes(OPEN));
  // `contributor` already includes the owner, and every author can already read as a viewer.
  await update(s, describe(notes({ read: ["viewer", "author"], create: ["owner"], update: ["contributor", "owner"], delete: [] })));
  await fails(s.asContributor.create({}), "forbidden");
  await update(s, describe({ ...notes({ read: ["viewer"], create: ["owner"], update: [], delete: [] }), fresh: notes(OPEN)["notes"]! }), 2);
});

// ---- Deleting the artifact ----

test("a deletion based on an old revision is refused", ["CHG-1"], async (h) => {
  const s = await setup(h);
  const next = describe(notes(), { version: "2" });
  await update(s, next);
  const before = await snapshot(s);
  for (const baseRevision of [1, 3]) {
    const { latest } = await fails(s.owner.call("artifacts/delete", { artifact: s.artifact, baseRevision }), "conflict");
    assert.deepEqual(latest, { revision: 2, description: next });
  }
  await fails(s.owner.call("artifacts/delete", { artifact: s.artifact } as any), "invalid_params");
  assert.deepEqual(await snapshot(s), before);
});

test("a deleted artifact is gone for everyone, also where it is open", ["CHG-7", "SES-6"], async (h) => {
  const s = await setup(h);
  const record = await s.asContributor.create({ text: "x" });
  await s.owner.call("sharing/setPublic", { artifact: s.artifact, public: true });
  const asNobody = await h.open(null, s.artifact);
  await s.owner.call("artifacts/delete", { artifact: s.artifact, baseRevision: 1 });

  for (const p of [s.owner, s.contributor, s.viewer, s.stranger]) {
    const a = { artifact: s.artifact };
    await fails(p.open(s.artifact), "not_found");
    for (const method of ["artifacts/get", "sharing/get", "export/mine", "export/all"] as const) await fails(p.call(method, a), "not_found");
    await fails(p.call("artifacts/delete", { ...a, baseRevision: 1 }), "not_found");
    await fails(p.call("sharing/setPublic", { ...a, public: true }), "not_found");
    await fails(p.call("records/delete", { ...a, collection: "notes", id: record.id, version: 1 }), "not_found");
  }
  await fails(h.open(null, s.artifact), "not_found");
  await fails(h.call(asNobody, "storage/list", { collection: "notes" }), "not_found");
  for (const opened of [s.asOwner, s.asContributor, s.asViewer]) {
    await fails(opened.call("identity/me", {}), "not_found");
    await fails(opened.list(), "not_found");
    await fails(opened.get(record.id), "not_found");
    await fails(opened.create({ text: "y" }), "not_found");
  }
  const again = await s.owner.call("artifacts/install", { description: describe(notes()), files: FILES });
  assert.notEqual(again.artifact, s.artifact);
  assert.deepEqual(await (await s.owner.open(again.artifact)).list(), []);
});

test("a deletion leaves other artifacts and accounts alone", ["CHG-8"], async (h) => {
  const s = await setup(h);
  const { artifact } = await s.owner.call("artifacts/install", { description: describe(notes()), files: FILES });
  await s.owner.call("sharing/grant", { artifact, user: s.contributor.id, role: "contributor" });
  const other = await s.contributor.open(artifact);
  await other.create({ text: "keep" });
  await s.asContributor.create({ text: "delete" });
  const copy = async () => ({ ...(await s.owner.call("export/all", { artifact })), exportedAt: "" });
  const before = await copy();
  await s.owner.call("artifacts/delete", { artifact: s.artifact, baseRevision: 1 });
  assert.deepEqual(await copy(), before);
  assert.equal((await other.call("identity/me", {})).user!.id, s.contributor.id);
  // Someone who only had access to the deleted artifact can still be given access to another.
  await s.owner.call("sharing/grant", { artifact, user: s.viewer.id, role: "viewer" });
  assert.equal((await (await s.viewer.open(artifact)).list()).length, 1);
});

// ---- Export ----

const setupExport = async (h: any) => {
  const s = await setup(h, notes(HIDDEN), { restricted: true });
  const mine = [await s.asContributor.create({ text: "one" })];
  mine.push(await s.asContributor.update(await s.asContributor.create({ text: "two" }), { n: 2 }));
  const theirs = await s.asOwner.create({ text: "owner's" });
  return { ...s, mine, theirs };
};

test("anyone can export what they wrote, even after losing access", ["EXP-1", "EXP-2", "EXP-4"], async (h) => {
  const s = await setupExport(h);
  const check = async () => {
    const mine = await s.contributor.call("export/mine", { artifact: s.artifact });
    matches("export", mine);
    assert.equal(mine.scope, "mine");
    assert.deepEqual(mine.records, { notes: s.mine });
    const text = JSON.stringify(mine);
    for (const hidden of [s.theirs.id, s.viewer.id, s.owner.subject, "<title>"]) assert.ok(!text.includes(hidden));
  };
  await check();
  await s.owner.call("sharing/revoke", { artifact: s.artifact, user: s.contributor.id });
  await fails(s.contributor.open(s.artifact), "not_found");
  await check();
  assert.deepEqual(Object.values((await s.viewer.call("export/mine", { artifact: s.artifact })).records).flat(), []);
  await fails(s.stranger.call("export/mine", { artifact: s.artifact }), "not_found");
});

test("an export of my records leaves out records that I only edited", ["EXP-2"], async (h) => {
  const s = await setup(h, notes(OPEN));
  await s.asContributor.update(await s.asOwner.create({ text: "owner's" }), { text: "edited" });
  assert.deepEqual(Object.values((await s.contributor.call("export/mine", { artifact: s.artifact })).records).flat(), []);
});

test("the owner can export everything", ["EXP-3", "EXP-4", "EXP-5"], async (h) => {
  const s = await setupExport(h);
  const gone = await s.asViewer.call("identity/me", {});
  await s.owner.call("sharing/revoke", { artifact: s.artifact, user: s.contributor.id });
  const all = await s.owner.call("export/all", { artifact: s.artifact });
  matches("export", all);
  assert.equal(all.scope, "all");
  assert.deepEqual(all.records["notes"]!.map((r) => r.id).sort(), [...s.mine, s.theirs].map((r) => r.id).sort());
  for (const record of [...s.mine, s.theirs]) assert.deepEqual(all.records["notes"]!.find((r) => r.id === record.id), record);
  assert.deepEqual(all.files, FILES);
  assert.equal(all.description!.restricted, true);
  assert.deepEqual(all.sharing, { owner: s.owner.id, public: false, publicWrite: false, members: [{ user: gone.user!.id, role: "viewer" }] });
  const people = [s.owner, s.contributor, s.viewer].map((p) => ({ id: p.id, name: p.name, issuer: "https://one.example", subject: p.subject }));
  const sort = (list: any[]) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(sort(all.people!), sort(people));
});

test("people who only edited a record are in the full export", ["EXP-5"], async (h) => {
  const s = await setup(h, notes(OPEN));
  await s.asContributor.update(await s.asOwner.create({ text: "x" }), { text: "y" });
  await s.owner.call("sharing/revoke", { artifact: s.artifact, user: s.contributor.id });
  assert.ok((await s.owner.call("export/all", { artifact: s.artifact })).people!.some((p) => p.id === s.contributor.id));
});

test("an export holds the current files exactly", ["EXP-3", "EXP-4"], async (h) => {
  const s = await setup(h, notes(OWN));
  const files: ArtifactFile[] = [{ path: "index.html", text: "é\r\n\u0000 end" }, { path: "img/dot.png", base64: "iVBORw0KGgo=" }];
  await s.owner.call("artifacts/update", { artifact: s.artifact, baseRevision: 1, description: describe(notes(OWN)), files });
  const all = await s.owner.call("export/all", { artifact: s.artifact });
  assert.equal(all.revision, 2);
  assert.deepEqual([...all.files!].sort((a, b) => (a.path < b.path ? 1 : -1)), files);
});
