import assert from "node:assert/strict";
import type { Access, Group } from "@aap/interface";
import { describe, fails, FILES, HIDDEN, notes, OPEN, OWN, person, setup, test } from "../kit.ts";

test("each group can do exactly what the description allows", ["PER-1"], async (h) => {
  // Who is in each group: the owner, a contributor, a viewer, and the author when they are only a viewer now.
  const members: Record<Group, string[]> = { viewer: ["owner", "contributor", "viewer", "author"], contributor: ["owner", "contributor"], owner: ["owner"], author: ["author"] };
  for (const groups of [["viewer"], ["contributor"], ["owner"], ["author"], ["owner", "author"], []] as Group[][]) {
    const access: Access = { read: ["viewer"], create: ["contributor"], update: groups, delete: groups };
    const s = await setup(h, notes(access));
    const author = await person(h, "Ada");
    await s.owner.call("sharing/grant", { artifact: s.artifact, user: author.id, role: "contributor" });
    const asAuthor = await author.open(s.artifact);
    const records = [];
    for (let i = 0; i < 4; i++) records.push(await asAuthor.create({ n: i }));
    await s.owner.call("sharing/grant", { artifact: s.artifact, user: author.id, role: "viewer" });
    const allowed = new Set(groups.flatMap((g) => members[g]));
    for (const [i, [who, opened]] of Object.entries({ owner: s.asOwner, contributor: s.asContributor, viewer: s.asViewer, author: asAuthor }).entries()) {
      const update = opened.update(records[i]!, { text: who });
      if (allowed.has(who)) await opened.delete(await update);
      else {
        await fails(update, "forbidden");
        await fails(opened.delete(records[i]!), "forbidden");
      }
    }
  }
});

test("create and read follow the description", ["PER-1"], async (h) => {
  for (const [create, who] of [[["viewer"], [1, 1, 1]], [["contributor"], [1, 1, 0]], [["owner"], [1, 0, 0]], [[], [0, 0, 0]]] as [any, number[]][]) {
    const s = await setup(h, notes({ ...OPEN, create }));
    for (const [i, opened] of [s.asOwner, s.asContributor, s.asViewer].entries()) {
      if (who[i]) await opened.create({ n: i });
      else await fails(opened.create({ n: i }), "forbidden");
    }
  }
  const s = await setup(h, notes({ read: ["contributor"], create: ["contributor"], update: ["contributor"], delete: ["owner"] }));
  const record = await s.asContributor.create({ n: 1 });
  assert.deepEqual(await s.asOwner.list(), [record]);
  assert.deepEqual(await s.asViewer.list(), []);
  await fails(s.asViewer.get(record.id), "not_found");
});

test("someone who may create but not read still gets their new record back", ["PER-1"], async (h) => {
  const s = await setup(h, notes({ read: ["owner"], create: ["viewer"], update: ["owner"], delete: ["owner"] }));
  const record = await s.asViewer.create({ text: "suggestion" });
  assert.equal(record.author, s.viewer.id);
  await fails(s.asViewer.get(record.id), "not_found");
  assert.deepEqual(await s.asOwner.list(), [record]);
});

test("a new artifact is private", ["PER-2", "PER-4"], async (h) => {
  const s = await setup(h);
  const fresh = (await s.owner.call("artifacts/install", { description: describe(notes()), files: FILES })).artifact;
  assert.deepEqual(await s.owner.call("sharing/get", { artifact: fresh }), { owner: s.owner.id, public: false, publicWrite: false, members: [] });
  for (const p of [s.contributor, s.viewer, s.stranger]) await fails(p.open(fresh), "not_found");
  await fails(h.open(null, fresh), "not_found");
});

test("updating the code shares nothing", ["PER-4"], async (h) => {
  const s = await setup(h);
  const before = await s.owner.call("sharing/get", { artifact: s.artifact });
  await s.owner.call("artifacts/update", { artifact: s.artifact, baseRevision: 1, description: describe(notes(), { version: "2", "x-public": true }), files: FILES });
  assert.deepEqual(await s.owner.call("sharing/get", { artifact: s.artifact }), before);
  await fails(s.stranger.open(s.artifact), "not_found");
});

test("only the owner can use the owner's powers", ["PER-3"], async (h) => {
  const s = await setup(h);
  const record = await s.asContributor.create({ text: "x" });
  const before = await s.owner.call("export/all", { artifact: s.artifact });
  for (const p of [s.contributor, s.viewer]) {
    const a = { artifact: s.artifact };
    await fails(p.call("sharing/get", a), "forbidden");
    await fails(p.call("sharing/grant", { ...a, user: p.id, role: "contributor" }), "forbidden");
    await fails(p.call("sharing/revoke", { ...a, user: s.viewer.id }), "forbidden");
    await fails(p.call("sharing/setPublic", { ...a, public: true }), "forbidden");
    await fails(p.call("artifacts/update", { ...a, baseRevision: 1, description: describe(notes()), files: FILES }), "forbidden");
    await fails(p.call("artifacts/delete", { ...a, baseRevision: 1 }), "forbidden");
    await fails(p.call("records/delete", { ...a, collection: "notes", id: record.id, version: 1 }), "forbidden");
    await fails(p.call("export/all", a), "forbidden");
    assert.equal((await p.call("artifacts/get", a)).revision, 1);
  }
  const after = await s.owner.call("export/all", { artifact: s.artifact });
  assert.deepEqual({ ...after, exportedAt: "" }, { ...before, exportedAt: "" });
});

test("people without an account can only read public artifacts", ["PER-5"], async (h) => {
  const s = await setup(h, notes({ ...OPEN, create: ["viewer"], update: ["viewer"], delete: ["viewer"] }));
  const record = await s.asContributor.create({ text: "hello" });
  await fails(h.open(null, s.artifact), "not_found");
  await s.owner.call("sharing/setPublic", { artifact: s.artifact, public: true, publicWrite: true });
  const session = await h.open(null, s.artifact);
  assert.deepEqual(await h.call(session, "identity/me", {}), { user: null, role: "viewer", readOnly: true });
  assert.deepEqual((await h.call(session, "storage/list", { collection: "notes" })).records, [record]);
  assert.deepEqual((await h.call(session, "storage/get", { collection: "notes", id: record.id })).record, record);
  await fails(h.call(session, "storage/create", { collection: "notes", data: {} }), "not_signed_in");
  await fails(h.call(session, "storage/update", { collection: "notes", id: record.id, version: 1, changes: {} }), "not_signed_in");
  await fails(h.call(session, "storage/delete", { collection: "notes", id: record.id, version: 1 }), "not_signed_in");
  await s.owner.call("sharing/setPublic", { artifact: s.artifact, public: false });
  await fails(h.call(session, "storage/list", { collection: "notes" }), "not_found");
});

test("people without an account see no hidden records", ["PER-5", "STO-12"], async (h) => {
  const s = await setup(h, notes(HIDDEN));
  await s.asContributor.create({ text: "private" });
  await s.owner.call("sharing/setPublic", { artifact: s.artifact, public: true });
  assert.deepEqual((await h.call(await h.open(null, s.artifact), "storage/list", { collection: "notes" })).records, []);
});

test("a signed-in stranger is a viewer of a public artifact", ["PER-6"], async (h) => {
  const s = await setup(h, notes({ ...OWN, create: ["viewer"] }));
  await s.owner.call("sharing/setPublic", { artifact: s.artifact, public: true });
  const opened = await s.stranger.open(s.artifact);
  assert.equal((await opened.call("identity/me", {})).role, "viewer");
  assert.equal((await s.asContributor.call("identity/me", {})).role, "contributor", "members keep their own role");
});

test("the owner decides whether strangers can change a public artifact", ["PER-9", "PER-10", "IDN-8", "SES-3"], async (h) => {
  const s = await setup(h, notes({ ...OWN, create: ["viewer"], delete: ["author"] }));
  const setPublic = (more: object) => s.owner.call("sharing/setPublic", { artifact: s.artifact, public: true, ...more });
  const readOnly = async (opened: typeof s.asViewer) => (await opened.call("identity/me", {})).readOnly;
  const create = { action: "create", collection: "notes", data: {} } as const;

  await setPublic({});
  assert.equal((await s.owner.call("sharing/get", { artifact: s.artifact })).publicWrite, false);
  const opened = await s.stranger.open(s.artifact);
  assert.equal(await readOnly(opened), true);
  await fails(opened.create({ text: "hello" }), "forbidden");
  await fails(opened.call("storage/batch", { changes: [create] }), "forbidden");

  // People with a role of their own do not depend on it.
  for (const invited of [s.asViewer, s.asContributor, s.asOwner]) {
    assert.equal(await readOnly(invited), false);
    await invited.create({ text: "invited" });
  }

  await setPublic({ publicWrite: true });
  assert.equal((await s.owner.call("sharing/get", { artifact: s.artifact })).publicWrite, true);
  assert.equal(await readOnly(opened), false);
  const record = await opened.update(await opened.create({ text: "hello" }), { text: "edited" });
  const other = (await opened.list()).find((r) => r.author === s.viewer.id)!;
  await fails(opened.update(other, { text: "mine now" }), "forbidden");
  await fails(opened.delete(other), "forbidden");

  // Turned off again, also for what the stranger wrote and in a session that is open.
  await setPublic({});
  assert.equal(await readOnly(opened), true);
  await fails(opened.update(record, { text: "again" }), "forbidden");
  await fails(opened.delete(record), "forbidden");
  await fails(opened.call("storage/batch", { changes: [{ action: "delete", collection: "notes", id: record.id, version: record.version }] }), "forbidden");
  assert.deepEqual(await opened.get(record.id), record);

  // Making an artifact private and public again does not bring it back.
  await setPublic({ publicWrite: true });
  await s.owner.call("sharing/setPublic", { artifact: s.artifact, public: false });
  await setPublic({});
  await fails(opened.create({ text: "hello" }), "forbidden");
  await fails(s.owner.call("sharing/setPublic", { artifact: s.artifact, public: false, publicWrite: true }), "invalid_params");
});

test("the owner's role cannot be changed", ["PER-7"], async (h) => {
  const s = await setup(h);
  for (const role of ["viewer", "contributor"] as const) await fails(s.owner.call("sharing/grant", { artifact: s.artifact, user: s.owner.id, role }), ["invalid_params", "forbidden"]);
  await fails(s.owner.call("sharing/revoke", { artifact: s.artifact, user: s.owner.id }), ["invalid_params", "forbidden"]);
  assert.equal((await s.asOwner.call("identity/me", {})).role, "owner");
  await fails(s.owner.call("sharing/grant", { artifact: s.artifact, user: "nobody", role: "viewer" }), "not_found");
});

test("the owner can delete any record from the owner surface", ["PER-8"], async (h) => {
  const s = await setup(h, notes(HIDDEN));
  const first = await s.asContributor.create({ text: "spam" });
  const second = await s.asContributor.update(first, { text: "more spam" });
  const params = { artifact: s.artifact, collection: "notes", id: first.id };
  assert.deepEqual((await fails(s.owner.call("records/delete", { ...params, version: 1 }), "conflict")).latest, second);
  await s.owner.call("records/delete", { ...params, version: 2 });
  await fails(s.asContributor.get(first.id), "not_found");
  await fails(s.owner.call("records/delete", { ...params, version: 2 }), "not_found");
});
