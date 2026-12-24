// Checks a description and its files: first the JSON Schema, then the rules that JSON Schema cannot express.
import { readFileSync } from "node:fs";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import type { ArtifactFile, Collection, Description, FieldType, Problem, Role } from "@aap/interface";
import { covers, own } from "./access.ts";
import { AapError } from "./errors.ts";

const schema = JSON.parse(readFileSync(new URL("../../../spec/schema/description.schema.json", import.meta.url), "utf8"));
const validate = new Ajv2020({ allErrors: true, strictRequired: false }).compile<Description>(schema);
const PATH = new RegExp(schema.$defs.path.pattern);

export function toProblems(errors: ErrorObject[] | null | undefined): Problem[] {
  return (errors ?? []).slice(0, 20).map((e) => {
    const extra = e.params["additionalProperty"] ?? e.params["unevaluatedProperty"];
    const values = e.params["allowedValues"] ?? (e.keyword === "const" ? [e.params["allowedValue"]] : undefined);
    return {
      path: e.instancePath || "/",
      message: (e.message ?? "is not valid") + (extra ? `: ${JSON.stringify(extra)}` : "") + (values ? `: ${JSON.stringify(values)}` : ""),
    };
  });
}

export function checkDescription(value: unknown, files: ArtifactFile[], features: string[]): Description {
  if (!validate(value)) throw new AapError("invalid_description", "The description does not match the schema.", { problems: toProblems(validate.errors) });
  const problems: Problem[] = [];
  const paths = new Set<string>();
  for (const { path } of files) {
    if (!PATH.test(path) || path.length > 200) problems.push({ path: "files", message: `${JSON.stringify(path)} is not a safe relative path` });
    if (paths.has(path)) problems.push({ path: "files", message: `${JSON.stringify(path)} appears twice` });
    paths.add(path);
  }
  if (!paths.has(value.entry)) problems.push({ path: "/entry", message: `${JSON.stringify(value.entry)} is not one of the artifact's files` });
  for (const [name, collection] of Object.entries(value.collections ?? {})) checkCollection(`/collections/${name}`, collection, problems);
  if (problems.length) throw new AapError("invalid_description", "The description breaks a rule of the spec.", { problems: problems.slice(0, 20) });

  const missing = (value.requires ?? []).filter((f) => !features.includes(f));
  if (missing.length) throw new AapError("unsupported", `This runtime does not offer ${missing.join(", ")}.`);
  return value;
}

function checkCollection(path: string, { schema, unique, access }: Collection, problems: Problem[]) {
  checkRequired(`${path}/schema`, schema, problems);

  for (const field of unique ?? []) {
    if (field === "$author") continue;
    const type = own(schema.properties, field)?.type;
    if (type !== "string" && type !== "integer" && type !== "boolean") {
      problems.push({ path: `${path}/unique`, message: `${JSON.stringify(field)} is not a string, integer or boolean field` });
    } else if (!schema.required?.includes(field)) {
      problems.push({ path: `${path}/unique`, message: `${JSON.stringify(field)} must also be in "required"` });
    }
  }

  for (const action of ["update", "delete"] as const) {
    for (const group of access[action]) {
      if (!covers(access.read, group)) problems.push({ path: `${path}/access/${action}`, message: `"${group}" cannot read these records, so it cannot ${action} them. Add it to "read"` });
    }
  }

  if (unique && !unique.includes("$author")) {
    const blind = access.create.filter((role) => !covers(access.read, role as Role));
    if (blind.length) problems.push({ path: `${path}/unique`, message: `must include "$author", because "${blind[0]}" can create records but not read all of them` });
  }
}

function checkRequired(path: string, type: FieldType, problems: Problem[]) {
  if (type.type === "array") checkRequired(`${path}/items`, type.items, problems);
  if (type.type !== "object") return;
  for (const name of type.required ?? []) {
    if (!own(type.properties, name)) problems.push({ path: `${path}/required`, message: `${JSON.stringify(name)} is not defined in "properties"` });
  }
  for (const [name, child] of Object.entries(type.properties)) checkRequired(`${path}/properties/${name}`, child, problems);
}
