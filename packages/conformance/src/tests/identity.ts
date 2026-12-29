import assert from "node:assert/strict";
import { ARTIFACT_METHODS, OWNER_METHODS } from "@aap/interface";
import { ISSUERS, unique } from "../harness.ts";
import { fails, FILES, describe, HIDDEN, notes, person, setup, test } from "../kit.ts";

// ---- Sessions ----

test("the artifact surface has no owner methods", ["SES-2"], async (h) => {
  const s = await setup(h);
  const params = { artifact: s.artifact, user: s.stranger.id, role: "viewer", public: true };
  for (const method of OWNER_METHODS) await fails(s.asOwner.call(method, params as any), "method_not_found");
  assert.equal((await s.owner.call("sharing/get", { artifact: s.artifact })).public, false);
});

test("the owner surface has no artifact methods, and unknown methods are refused", ["SES-2"], async (h) => {
  const s = await setup(h);
  for (const method of ARTIFACT_METHODS) await fails(s.owner.call(method, {} as any), "method_not_found");
  await fails(s.asOwner.call("storage/nope" as any, {}), "method_not_found");
  await fails(s.asOwner.call("constructor" as any, {}), "method_not_found");
});

test("a message cannot name another person or artifact", ["SES-1", "SES-4"], async (h) => {
  const s = await setup(h);
  const other = await setup(h);
  await other.asOwner.create({ text: "other artifact" });
  for (const extra of [{ artifact: other.artifact }, { user: s.owner.id }, { session: s.owner.session }, { role: "owner" }]) {
    await fails(s.asContributor.call("storage/list", { collection: "notes", ...extra } as any), "invalid_params");
    await fails(s.asContributor.call("storage/create", { collection: "notes", data: {}, ...extra } as any), "invalid_params");
  }
  assert.deepEqual(await s.asContributor.list(), [], "artifacts do not share records");
});

test("wrong parameters are refused", ["SES-4"], async (h) => {
  const s = await setup(h);
  const bad: [string, unknown][] = [
    ["storage/get", {}], ["storage/get", { collection: "notes", id: 5 }], ["storage/list", { collection: "notes", limit: 0 }],
    ["storage/list", { collection: "notes", limit: 101 }], ["storage/list", { collection: "notes", limit: 1.5 }],
    ["storage/list", { collection: "notes", where: { nope: 1 } }], ["storage/list", { collection: "notes", where: { text: 1 } }],
    ["storage/list", { collection: "notes", orderBy: { field: "nope" } }], ["storage/list", { collection: "notes", orderBy: { field: "done" } }],
    ["storage/list", { collection: "notes", orderBy: { field: "n", direction: "up" } }],
    ["storage/list", { collection: "notes", orderBy: { field: "n" }, range: { gt: "a" } }],
    ["storage/list", { collection: "notes", cursor: "not a cursor" }], ["storage/create", { collection: "notes", data: [] }],
    ["storage/create", { collection: "notes", data: {}, retryKey: "x".repeat(129) }],
    ["storage/update", { collection: "notes", id: "x", changes: {} }], ["storage/update", { collection: "notes", id: "x", version: "1", changes: {} }],
    ["storage/delete", { collection: "notes", id: "x" }], ["identity/users", { ids: "x" }],
  ];
  for (const [method, params] of bad) await fails(s.asContributor.call(method as any, params as any), "invalid_params");
  await fails(s.owner.call("sharing/grant", { artifact: s.artifact, user: s.viewer.id, role: "owner" as any }), "invalid_params");
  await fails(s.owner.call("sharing/setPublic", { artifact: s.artifact, public: "yes" as any }), "invalid_params");
});

test("responses follow JSON-RPC", ["SES-5"], async (h) => {
  const s = await setup(h);
  for (const id of [7, "seven"]) {
    const ok = await h.raw(s.asOwner.session, { jsonrpc: "2.0", id, method: "identity/me", params: {} });
    assert.deepEqual([ok.jsonrpc, ok.id, "result" in ok, "error" in ok], ["2.0", id, true, false]);
  }
  const bad = await h.raw(s.asOwner.session, { jsonrpc: "2.0", id: "x", method: "nope" });
  assert.deepEqual([bad.id, bad.error.code, bad.error.data.code, typeof bad.error.message], ["x", -32601, "method_not_found", "string"]);
  const notRpc = await h.raw(s.asOwner.session, { id: "y", method: "identity/me" });
  assert.deepEqual([notRpc.error.code, notRpc.error.data.code], [-32600, "invalid_request"]);
});

test("access that is taken away stops at once in open sessions", ["SES-3"], async (h) => {
  const s = await setup(h);
  const record = await s.asContributor.create({ text: "mine" });
  await s.owner.call("sharing/grant", { artifact: s.artifact, user: s.contributor.id, role: "viewer" });
  await fails(s.asContributor.create({ text: "again" }), "forbidden");
  await s.owner.call("sharing/revoke", { artifact: s.artifact, user: s.contributor.id });
  await fails(s.asContributor.get(record.id), "not_found");
  await fails(s.asContributor.list(), "not_found");
  await fails(s.asContributor.create({ text: "again" }), "not_found");
  await fails(s.asContributor.update(record, { text: "x" }), "not_found");
  await fails(s.asContributor.call("identity/me", {}), "not_found");
});

test("a private artifact looks as if it does not exist", ["SES-6", "PER-2"], async (h) => {
  const s = await setup(h);
  const missing = unique("nothing-here");
  const params = { baseRevision: 1, description: describe(), files: FILES };
  const calls: [string, (artifact: string) => Promise<unknown>][] = [
    ["open", (a) => s.stranger.open(a)],
    ["get", (a) => s.stranger.call("artifacts/get", { artifact: a })],
    ["update", (a) => s.stranger.call("artifacts/update", { artifact: a, ...params })],
    ["sharing", (a) => s.stranger.call("sharing/get", { artifact: a })],
    ["grant", (a) => s.stranger.call("sharing/grant", { artifact: a, user: s.stranger.id, role: "viewer" })],
    ["public", (a) => s.stranger.call("sharing/setPublic", { artifact: a, public: true })],
    ["export all", (a) => s.stranger.call("export/all", { artifact: a })],
    ["export mine", (a) => s.stranger.call("export/mine", { artifact: a })],
    ["records", (a) => s.stranger.call("records/delete", { artifact: a, collection: "notes", id: "x", version: 1 })],
  ];
  for (const [name, call] of calls) assert.deepEqual(await fails(call(s.artifact), "not_found"), await fails(call(missing), "not_found"), name);
});

test("lists the features that it offers", ["SES-7"], async (h) => {
  const s = await setup(h);
  const info = await s.asViewer.call("runtime/info", {});
  assert.equal(info.aap, "0.1");
  const watch = s.asViewer.call("storage/watch", { collection: "notes" });
  if (info.features.includes("storage.watch")) await watch;
  else await fails(watch, "unsupported");
  assert.deepEqual(info.features.filter((f) => f !== "storage.watch"), [], "this version defines no other features");
});

// ---- Identity ----

test("refuses bad ID tokens", ["IDN-1"], async (h) => {
  const claims = { sub: unique("sub"), name: "Mallory" };
  const good = await h.token(claims);
  await h.signIn(good);
  const [header, body, signature] = good.split(".") as [string, string, string];
  const edit = (part: string, change: object) =>
    Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(part, "base64url").toString()), ...change })).toString("base64url");
  const bad = {
    "wrong audience": await h.token(claims, { audience: "someone-else" }),
    "expired an hour ago": await h.token(claims, { expires: Math.floor(Date.now() / 1000) - 3600 }),
    "unknown issuer": await h.token(claims, { issuer: "https://evil.example", signedBy: ISSUERS[0] }),
    "signed with another issuer's key": await h.token(claims, { issuer: ISSUERS[0], signedBy: ISSUERS[1] }),
    "changed after signing": [header, edit(body, { sub: "someone-else" }), signature].join("."),
    "no signature": [edit(header, { alg: "none" }), body, ""].join("."),
    "no subject": await h.token({ name: "Mallory" }),
    "not a token": "hello",
  };
  for (const [why, token] of Object.entries(bad)) {
    await assert.rejects(h.signIn(token), { name: "Error", message: /signIn failed/ }, `accepted a token: ${why}`);
  }
});

test("a person is an issuer and subject together", ["IDN-2"], async (h) => {
  const { artifact } = await (async () => {
    const owner = await person(h);
    const installed = await owner.call("artifacts/install", { description: describe(), files: FILES });
    await owner.call("sharing/setPublic", { artifact: installed.artifact, public: true });
    return installed;
  })();
  const email = `${unique("mail")}@example.com`;
  const who = async (sub: string, issuer: string, name: string) => {
    const session = await h.signIn(await h.token({ sub, name, email }, { issuer }));
    return (await h.call(await h.open(session, artifact), "identity/me", {})).user!.id;
  };
  const sub = unique("sub");
  const first = await who(sub, ISSUERS[0], "Ann");
  assert.equal(await who(sub, ISSUERS[0], "Ann Renamed"), first, "signing in again gives the same user");
  assert.notEqual(await who(sub, ISSUERS[1], "Ann"), first, "the same subject at another issuer is someone else");
  assert.notEqual(await who(unique("sub"), ISSUERS[0], "Ann"), first, "the same email address does not join two people");
});

test("artifact code never sees tokens, emails or provider IDs", ["IDN-3"], async (h) => {
  // Every response on the artifact surface is checked for these values, in all tests. This one calls each method.
  const s = await setup(h, notes(HIDDEN));
  const record = await s.asContributor.create({ text: "x" });
  await s.asContributor.call("runtime/info", {});
  await s.asContributor.call("identity/me", {});
  await s.asContributor.call("identity/users", { ids: [s.owner.id, s.contributor.id, s.viewer.id] });
  await s.asContributor.list();
  const updated = await s.asContributor.update(await s.asContributor.get(record.id), { text: "y" });
  await fails(s.asContributor.update(record, { text: "z" }), "conflict");
  await s.asContributor.delete(updated);
  for (const p of [s.owner, s.contributor]) assert.ok(!p.id.includes(p.subject));
});

test("the name comes from the provider, and is never an email address", ["IDN-4", "IDN-5"], async (h) => {
  const p = await person(h, "Zoë 漢字");
  const { artifact } = await p.call("artifacts/install", { description: describe(), files: FILES });
  assert.deepEqual(await (await p.open(artifact)).call("identity/me", {}), { user: { id: p.id, name: "Zoë 漢字" }, role: "owner", readOnly: false });

  const email = `${unique("mail")}@example.com`;
  const nameless = await h.signIn(await h.token({ sub: unique("sub"), email, preferred_username: email }));
  await p.call("sharing/setPublic", { artifact, public: true });
  const me = await h.call(await h.open(nameless, artifact), "identity/me", {});
  assert.ok(me.user!.name.length > 0);
  assert.ok(!me.user!.name.includes("@") && !email.startsWith(me.user!.name));
});

test("each person sees who they are", ["IDN-5"], async (h) => {
  const s = await setup(h);
  for (const [opened, p, role] of [[s.asOwner, s.owner, "owner"], [s.asContributor, s.contributor, "contributor"], [s.asViewer, s.viewer, "viewer"]] as const) {
    assert.deepEqual(await opened.call("identity/me", {}), { user: { id: p.id, name: p.name }, role, readOnly: false });
  }
});

test("looks up only people connected to the artifact", ["IDN-6"], async (h) => {
  const s = await setup(h);
  await s.asContributor.create({ text: "x" });
  await s.owner.call("sharing/revoke", { artifact: s.artifact, user: s.contributor.id });
  const { users } = await s.asViewer.call("identity/users", { ids: [s.contributor.id, s.stranger.id, "nobody", s.owner.id] });
  assert.deepEqual(users.map((u) => [u.id, u.name]).sort(), [[s.contributor.id, "Cole"], [s.owner.id, "Olive"]].sort());
  for (const user of users) assert.deepEqual(Object.keys(user).sort(), ["id", "name"]);
});
