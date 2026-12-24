// Checks the parameters of a call. Unknown names are refused.
import { AapError } from "./errors.ts";
import { isObject } from "./data.ts";

type Check = (value: unknown) => string | undefined;

export const text = (max = 1000): Check => (v) => (typeof v === "string" && v.length <= max ? undefined : `must be text of up to ${max} characters`);
export const integer: Check = (v) => (Number.isSafeInteger(v) ? undefined : "must be a whole number");
export const boolean: Check = (v) => (typeof v === "boolean" ? undefined : "must be true or false");
export const object: Check = (v) => (isObject(v) ? undefined : "must be an object");
export const anything: Check = () => undefined;
export const oneOf = (...values: string[]): Check => (v) => (values.includes(v as string) ? undefined : `must be one of ${values.join(", ")}`);
export const list = (item: Check, max: number): Check => (v) => {
  if (!Array.isArray(v) || v.length > max) return `must be a list of up to ${max} items`;
  return v.map(item).find((problem) => problem);
};
export const shape = (required: Record<string, Check>, optional: Record<string, Check> = {}): Check => (v) => {
  if (!isObject(v)) return "must be an object";
  for (const name of Object.keys(v)) if (!Object.hasOwn(required, name) && !Object.hasOwn(optional, name)) return `has an unknown name, ${JSON.stringify(name)}`;
  for (const name of Object.keys(required)) if (!Object.hasOwn(v, name)) return `needs ${JSON.stringify(name)}`;
  for (const [name, value] of Object.entries(v)) {
    const problem = (required[name] ?? optional[name])!(value);
    if (problem) return `${JSON.stringify(name)} ${problem}`;
  }
  return undefined;
};

export function check(params: unknown, required: Record<string, Check>, optional?: Record<string, Check>) {
  const problem = shape(required, optional)(params);
  if (problem) throw new AapError("invalid_params", `The parameters are wrong: ${problem}.`);
}
