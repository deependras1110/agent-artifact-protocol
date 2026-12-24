// Checks every example in spec/examples against the JSON Schema.
import { readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";

const spec = new URL("../spec/", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, spec), "utf8"));
const list = (dir: string) => readdirSync(new URL(dir, spec)).filter((f) => f.endsWith(".json"));

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
for (const file of list("schema/")) ajv.addSchema(read(`schema/${file}`));
const validate = ajv.getSchema("urn:aap:0.1:description")!;

for (const file of list("examples/valid/")) {
  test(`valid: ${file}`, () => {
    assert.ok(validate(read(`examples/valid/${file}`)), ajv.errorsText(validate.errors));
  });
}

for (const file of list("examples/invalid/")) {
  test(`invalid: ${file}`, () => {
    const { reason, caughtBy, description } = read(`examples/invalid/${file}`);
    assert.ok(reason.length > 10, "says why it must fail");
    // Rules that JSON Schema cannot express are checked against a real runtime by the conformance tests.
    assert.equal(validate(description), caughtBy === "rule", ajv.errorsText(validate.errors));
  });
}
