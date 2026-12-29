// The AAP 0.1 messages as TypeScript types. The written spec in spec/aap.md is the source for behavior.

export const AAP_VERSION = "0.1";

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

// ---- Description file ----

export type Role = "viewer" | "contributor" | "owner";
export type Group = Role | "author";
export type Action = "read" | "create" | "update" | "delete";
export type Access = Record<Action, Group[]>;

interface TypeBase {
  description?: string;
  deprecated?: boolean;
}
export interface StringType extends TypeBase {
  type: "string";
  minLength?: number;
  maxLength?: number;
  enum?: string[];
}
export interface NumberType extends TypeBase {
  type: "number" | "integer";
  minimum?: number;
  maximum?: number;
}
export interface BooleanType extends TypeBase {
  type: "boolean";
}
export interface ArrayType extends TypeBase {
  type: "array";
  items: FieldType;
  minItems?: number;
  maxItems?: number;
}
export interface ObjectType extends TypeBase {
  type: "object";
  properties: Record<string, FieldType>;
  required?: string[];
}
export type FieldType = StringType | NumberType | BooleanType | ArrayType | ObjectType;

export interface Collection {
  description?: string;
  schema: ObjectType;
  unique?: string[];
  access: Access;
}

export interface Description {
  aap: string;
  id: string;
  name: string;
  description?: string;
  version: string;
  madeBy?: { type: "agent" | "person" | "tool"; name: string }[];
  entry: string;
  restricted?: boolean;
  requires?: string[];
  collections?: Record<string, Collection>;
  [extension: `x-${string}`]: Json;
}

export type ArtifactFile = { path: string; text: string } | { path: string; base64: string };

// ---- Records and people ----

export interface StoredRecord {
  id: string;
  version: number;
  author: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  data: JsonObject;
}

export interface User {
  id: string;
  name: string;
}

// ---- Artifact surface: everything that artifact code can call ----

export interface ListParams {
  collection: string;
  where?: Record<string, string | number | boolean>;
  orderBy?: { field: string; direction?: "asc" | "desc" };
  range?: Partial<Record<"gt" | "gte" | "lt" | "lte", string | number>>;
  limit?: number;
  cursor?: string;
}

/** One change in `storage/batch`. Each does the same as the call with its name. */
export type BatchChange =
  | { action: "create"; collection: string; data: JsonObject }
  | { action: "update"; collection: string; id: string; version: number; changes: JsonObject }
  | { action: "delete"; collection: string; id: string; version: number };

export interface ArtifactMethods {
  "runtime/info": { params: {}; result: { aap: string; features: string[] } };
  "identity/me": {
    params: {};
    /** `readOnly` is true if the person cannot create, update or delete anything here, whatever the description allows. */
    result: { user: User | null; role: Role; readOnly: boolean };
  };
  "identity/users": { params: { ids: string[] }; result: { users: User[] } };
  "storage/get": { params: { collection: string; id: string }; result: { record: StoredRecord } };
  "storage/list": { params: ListParams; result: { records: StoredRecord[]; nextCursor?: string } };
  "storage/create": {
    params: { collection: string; data: JsonObject; retryKey?: string };
    result: { record: StoredRecord };
  };
  "storage/update": {
    params: { collection: string; id: string; version: number; changes: JsonObject };
    result: { record: StoredRecord };
  };
  "storage/delete": { params: { collection: string; id: string; version: number }; result: {} };
  "storage/batch": {
    params: { changes: BatchChange[]; retryKey?: string };
    /** One entry for each change, in the same order. `null` stands for a deleted record. */
    result: { records: (StoredRecord | null)[] };
  };
  "storage/watch": { params: { collection: string }; result: {} };
}

/** Sent by the runtime after `storage/watch`. */
export interface ChangedNotification {
  jsonrpc: "2.0";
  method: "storage/changed";
  params: { collection: string };
}

// ---- Owner surface: never available to artifact code ----

export interface LoosenedAccess {
  collection: string;
  action: Action;
  groups: Group[];
}

export interface Sharing {
  owner: string;
  public: boolean;
  /** Whether signed-in people without a role of their own may do what the description allows viewers to do. */
  publicWrite: boolean;
  members: { user: string; role: "viewer" | "contributor" }[];
}

export interface OwnerMethods {
  "artifacts/install": {
    params: { description: Description; files: ArtifactFile[] };
    result: { artifact: string; revision: number };
  };
  "artifacts/get": {
    params: { artifact: string };
    result: { artifact: string; revision: number; role: Role; description: Description };
  };
  "artifacts/update": {
    params: {
      artifact: string;
      baseRevision: number;
      description: Description;
      files: ArtifactFile[];
      approve?: LoosenedAccess[];
    };
    result: { revision: number };
  };
  "artifacts/delete": { params: { artifact: string; baseRevision: number }; result: {} };
  "sharing/get": { params: { artifact: string }; result: Sharing };
  "sharing/grant": {
    params: { artifact: string; user: string; role: "viewer" | "contributor" };
    result: {};
  };
  "sharing/revoke": { params: { artifact: string; user: string }; result: {} };
  "sharing/setPublic": { params: { artifact: string; public: boolean; publicWrite?: boolean }; result: {} };
  "records/delete": {
    params: { artifact: string; collection: string; id: string; version: number };
    result: {};
  };
  "export/mine": { params: { artifact: string }; result: Export };
  "export/all": { params: { artifact: string }; result: Export };
}

export interface Export {
  aapExport: string;
  scope: "mine" | "all";
  exportedAt: string;
  artifact: { artifact: string; id: string; name: string; version: string };
  records: Record<string, StoredRecord[]>;
  // Only when scope is "all":
  revision?: number;
  description?: Description;
  files?: ArtifactFile[];
  sharing?: Sharing;
  people?: (User & { issuer?: string; subject?: string })[];
}

export type Methods = ArtifactMethods & OwnerMethods;
export type MethodName = keyof Methods;

export const ARTIFACT_METHODS = [
  "runtime/info",
  "identity/me",
  "identity/users",
  "storage/get",
  "storage/list",
  "storage/create",
  "storage/update",
  "storage/delete",
  "storage/batch",
  "storage/watch",
] as const satisfies (keyof ArtifactMethods)[];

export const OWNER_METHODS = [
  "artifacts/install",
  "artifacts/get",
  "artifacts/update",
  "artifacts/delete",
  "sharing/get",
  "sharing/grant",
  "sharing/revoke",
  "sharing/setPublic",
  "records/delete",
  "export/mine",
  "export/all",
] as const satisfies (keyof OwnerMethods)[];

// ---- Errors ----

export const ERROR_CODES = {
  invalid_request: -32600,
  method_not_found: -32601,
  invalid_params: -32602,
  internal: -32603,
  not_signed_in: -32001,
  forbidden: -32002,
  not_found: -32003,
  conflict: -32004,
  duplicate: -32005,
  invalid_record: -32006,
  invalid_description: -32007,
  incompatible: -32008,
  approval_required: -32009,
  limit_exceeded: -32010,
  unsupported: -32011,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface Problem {
  path: string;
  message: string;
}

export interface ErrorData {
  code: ErrorCode;
  /** `conflict`: the current record, or the current revision and description. */
  latest?: StoredRecord | { revision: number; description: Description };
  /** `duplicate`: the fields in the `unique` rule. */
  fields?: string[];
  /** `invalid_record`, `invalid_description` and `incompatible`. */
  problems?: Problem[];
  /** `storage/batch`: the position of the first change that failed, counted from 0. */
  index?: number;
  /** `approval_required`: what would get looser. */
  changes?: LoosenedAccess[];
}

// ---- JSON-RPC ----

export interface Request {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: JsonObject;
}

export type Response =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string; data: ErrorData } };
