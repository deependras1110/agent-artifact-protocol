// Checks and changes the data inside a record. Pure functions, with no storage.
import type { Collection, FieldType, Json, JsonObject, Problem } from "@aap/interface";
import { AapError } from "./errors.ts";

export const MAX_BYTES = 100_000;
/** For all changes of one batch together. */
export const MAX_BATCH_BYTES = 1_000_000;
const MAX_DEPTH = 100;
const MAX_PROBLEMS = 20;

/** Returns what is wrong with the data, or an empty list. The schema was checked when the artifact was installed. */
export function problemsWith(data: JsonObject, { schema }: Collection): Problem[] {
  const problems: Problem[] = [];
  compare(data, schema, "", problems);
  return problems;
}

/** The small part of JSON Schema that the spec allows, plus the spec's own rules for text, whole numbers and unknown fields. */
function compare(value: Json, type: FieldType, path: string, problems: Problem[]) {
  const wrong = (message: string, at = path) => {
    if (problems.length < MAX_PROBLEMS) problems.push({ path: at || "/", message });
  };
  switch (type.type) {
    case "string": {
      if (typeof value !== "string") return wrong("must be text");
      if (value.includes("\0")) wrong("must not contain the character U+0000");
      if (!value.isWellFormed()) wrong("must be valid Unicode");
      const length = type.minLength === undefined && type.maxLength === undefined ? 0 : [...value].length; // counts code points
      if (type.minLength !== undefined && length < type.minLength) wrong(`must have at least ${type.minLength} characters`);
      if (type.maxLength !== undefined && length > type.maxLength) wrong(`must have at most ${type.maxLength} characters`);
      if (type.enum && !type.enum.includes(value)) wrong(`must be one of ${JSON.stringify(type.enum)}`);
      return;
    }
    case "integer":
    case "number":
      if (typeof value !== "number") return wrong("must be a number");
      if (type.type === "integer" && !Number.isSafeInteger(value)) wrong("must be a whole number between -(2^53 - 1) and 2^53 - 1");
      if (type.minimum !== undefined && value < type.minimum) wrong(`must be at least ${type.minimum}`);
      if (type.maximum !== undefined && value > type.maximum) wrong(`must be at most ${type.maximum}`);
      return;
    case "boolean":
      if (typeof value !== "boolean") wrong("must be true or false");
      return;
    case "array":
      if (!Array.isArray(value)) return wrong("must be a list");
      if (type.minItems !== undefined && value.length < type.minItems) wrong(`must have at least ${type.minItems} items`);
      if (type.maxItems !== undefined && value.length > type.maxItems) wrong(`must have at most ${type.maxItems} items`);
      value.forEach((item, i) => compare(item, type.items, `${path}/${i}`, problems));
      return;
    case "object":
      if (!isObject(value)) return wrong("must be an object");
      for (const name of type.required ?? []) if (!Object.hasOwn(value, name)) wrong("is required", `${path}/${name}`);
      for (const [name, child] of Object.entries(value)) {
        if (Object.hasOwn(type.properties, name)) compare(child, type.properties[name]!, `${path}/${name}`, problems);
        else wrong("is not a field in the schema", `${path}/${name}`);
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
