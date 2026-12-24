// Checks and changes the data inside a record. Pure functions, with no storage.
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import type { Collection, FieldType, Json, JsonObject, Problem } from "@aap/interface";
import { toProblems } from "./description.ts";
import { AapError } from "./errors.ts";

export const MAX_BYTES = 100_000;
const MAX_DEPTH = 100;

const ajv = new Ajv2020({ allErrors: true, strictRequired: false, ownProperties: true, addUsedSchema: false });
const compiled = new WeakMap<object, ValidateFunction>();

/** The spec refuses fields that the schema does not define, at every level. */
function closed(type: FieldType): object {
  if (type.type === "array") return { ...type, items: closed(type.items) };
  if (type.type !== "object") return type;
  const properties = Object.fromEntries(Object.entries(type.properties).map(([name, child]) => [name, closed(child)]));
  return { ...type, properties, additionalProperties: false };
}

/** Returns what is wrong with the data, or an empty list. */
export function problemsWith(data: JsonObject, collection: Collection): Problem[] {
  let validate = compiled.get(collection);
  if (!validate) compiled.set(collection, (validate = ajv.compile(closed(collection.schema))));
  const problems = validate(data) ? [] : toProblems(validate.errors);
  walk(data, collection.schema, "", problems);
  return problems.slice(0, 20);
}

function walk(value: Json, type: FieldType | undefined, path: string, problems: Problem[]) {
  if (typeof value === "string") {
    if (value.includes("\0")) problems.push({ path, message: "must not contain the character U+0000" });
    if (!value.isWellFormed()) problems.push({ path, message: "must be valid Unicode" });
  } else if (typeof value === "number") {
    if (type?.type === "integer" && !Number.isSafeInteger(value)) problems.push({ path, message: "must be a whole number between -(2^53 - 1) and 2^53 - 1" });
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, type?.type === "array" ? type.items : undefined, `${path}/${i}`, problems));
  } else if (value) {
    for (const [name, child] of Object.entries(value)) {
      walk(child, type?.type === "object" && Object.hasOwn(type.properties, name) ? type.properties[name] : undefined, `${path}/${name}`, problems);
    }
  }
}

export function checkData(data: JsonObject, collection: Collection) {
  const problems = problemsWith(data, collection);
  if (problems.length) throw new AapError("invalid_record", "The data does not match the collection's schema.", { problems });
}

/** Runs on everything that arrives, before any code that calls itself for nested values. */
export function checkSize(data: JsonObject) {
  const stack: [Json, number][] = [[data, 0]];
  for (let next = stack.pop(); next; next = stack.pop()) {
    const [value, depth] = next;
    if (depth > MAX_DEPTH) throw new AapError("limit_exceeded", `Data can be nested up to ${MAX_DEPTH} levels.`);
    if (value && typeof value === "object") for (const child of Object.values(value)) stack.push([child, depth + 1]);
  }
  if (Buffer.byteLength(JSON.stringify(data)) > MAX_BYTES) throw new AapError("limit_exceeded", `A record can hold up to ${MAX_BYTES} bytes.`);
}

/** JSON Merge Patch, RFC 7396. Object.fromEntries keeps a key such as "__proto__" an ordinary key. */
export function mergePatch(target: Json | undefined, patch: Json): Json {
  if (!isObject(patch)) return patch;
  const merged = new Map(isObject(target) ? Object.entries(target) : []);
  for (const [name, change] of Object.entries(patch)) {
    if (change === null) merged.delete(name);
    else merged.set(name, mergePatch(merged.get(name), change));
  }
  return Object.fromEntries(merged);
}

/** The text that must be different for every record in a collection with a `unique` rule. */
export function uniqueKey(collection: Collection, author: string, data: JsonObject): string | null {
  if (!collection.unique) return null;
  return JSON.stringify(collection.unique.map((field) => (field === "$author" ? author : data[field])));
}

export const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
