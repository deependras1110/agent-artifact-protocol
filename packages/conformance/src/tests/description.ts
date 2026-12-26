import assert from "node:assert/strict";
import { describe, fails, FILES, listSpec, notes, object, OPEN, person, readSpec, test } from "../kit.ts";

for (const file of listSpec("examples/valid/")) {
  test(`installs the example ${file}`, ["DESC-1", "DESC-10"], async (h) => {
    const description = readSpec(`examples/valid/${file}`);
    const offered = await features(h);
    if ((description.requires ?? []).some((f: string) => !offered.includes(f))) return;
    const p = await person(h);
    const { artifact, revision } = await p.call("artifacts/install", { description, files: FILES });
    assert.equal(revision, 1);
    const got = await p.call("artifacts/get", { artifact });
    assert.deepEqual(got.description, description);
    assert.equal(got.role, "owner");
  });
}

for (const file of listSpec("examples/invalid/")) {
  const { rule, reason, description } = readSpec(`examples/invalid/${file}`);
  test(`refuses the example ${file}: ${reason}`, [rule, "DESC-2"], async (h) => {
    const p = await person(h);
    const { problems } = await fails(p.call("artifacts/install", { description, files: FILES }), "invalid_description");
    assert.ok(problems?.length, "lists the problems");
    for (const problem of problems) {
      assert.equal(typeof problem.path, "string");
      assert.ok(problem.message.length > 0);
    }
  });
}

async function features(h: any): Promise<string[]> {
  const p = await person(h);
  const { artifact } = await p.call("artifacts/install", { description: describe(), files: FILES });
  return (await (await p.open(artifact)).call("runtime/info", {})).features;
}

test("refuses an artifact without its entry file", ["DESC-3"], async (h) => {
  const p = await person(h);
  await fails(p.call("artifacts/install", { description: describe(), files: [{ path: "other.html", text: "" }] }), "invalid_description");
  await fails(p.call("artifacts/install", { description: describe(), files: [] }), "invalid_description");
});

test("refuses unsafe and repeated file paths", ["DESC-9"], async (h) => {
  const p = await person(h);
  for (const path of ["../up.js", "/etc/passwd", "a/../../b", "a//b", "a\\b", "./a", ""]) {
    await fails(p.call("artifacts/install", { description: describe(), files: [...FILES, { path, text: "" }] }), "invalid_description");
  }
  await fails(p.call("artifacts/install", { description: describe(), files: [...FILES, ...FILES] }), "invalid_description");
});

test("accepts an artifact of 25,000,000 bytes", ["DESC-14"], async (h) => {
  const p = await person(h);
  const used = FILES.reduce((sum, file) => sum + ("text" in file ? Buffer.byteLength(file.text) : Buffer.from(file.base64, "base64").length), 0);
  const large = Buffer.alloc(25_000_000 - used, 7).toString("base64");
  const { artifact } = await p.call("artifacts/install", { description: describe(), files: [...FILES, { path: "large.bin", base64: large }] });
  assert.equal((await p.call("artifacts/get", { artifact })).revision, 1);
});

test("refuses an artifact that needs a missing feature", ["DESC-8"], async (h) => {
  const p = await person(h);
  await fails(p.call("artifacts/install", { description: describe(undefined, { requires: ["test.noSuchFeature"] }), files: FILES }), "unsupported");
});

test("checks the description again when the code is updated", ["DESC-1", "DESC-6"], async (h) => {
  const p = await person(h);
  const { artifact } = await p.call("artifacts/install", { description: describe(notes()), files: FILES });
  for (const bad of [
    describe(notes(), { visibility: "public" } as any),
    describe(notes({ ...OPEN, read: ["owner"] })),
    describe({ notes: { schema: object({}, ["x"]), access: OPEN } }),
  ]) {
    await fails(p.call("artifacts/update", { artifact, baseRevision: 1, description: bad, files: FILES }), "invalid_description");
  }
});
