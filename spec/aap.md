# Agent Artifact Protocol, version 0.1

Status: draft. Nothing here is stable yet.

This spec defines how an artifact made by an AI is described, and how it uses identity, storage and permissions in any runtime.

## 1. Reading this spec

MUST, MUST NOT, SHOULD, SHOULD NOT and MAY have the meanings in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when written in capitals.

Every MUST has an ID, such as **STO-1**. Each one either has a conformance test or is marked "Not testable" with the reason. A runtime conforms to this version if it passes every required conformance test and follows the rules marked "Not testable".

### Roles

| Role | What it is |
| --- | --- |
| Builder | The AI, person or tool that makes an artifact |
| Artifact | The thing made: a description file and the files it needs |
| Runtime | Whatever stores and opens artifacts, from a laptop to a hosted service |

### Terms

| Term | Meaning |
| --- | --- |
| Installed artifact | One copy of an artifact in a runtime, with its own ID, people and records. Two teams that install the same artifact share nothing |
| Owner | The person who installed it. Each installed artifact has one owner |
| Session | A connection that the runtime opened for one person on one surface |
| Surface | The set of calls that a session can make |

### What a runtime can trust

Artifact code is untrusted. It can be wrong, malicious or changed by whoever opened it. The runtime therefore does everything that such code cannot be trusted to do: authorship, times, versions, permissions, valid data, uniqueness and conflicts.

A record's author is the signed-in person whose session created it. This does not prove that the person meant to create it, because artifact code acts on behalf of whoever opens it.

## 2. The description file

An artifact is a set of files. One of them is `aap.json`, the description, at the top level. Its format is [description.schema.json](schema/description.schema.json), and there are [valid](examples/valid) and [invalid](examples/invalid) examples.

A static document needs only this:

```json
{
  "aap": "0.1",
  "id": "lease-summary",
  "name": "Lease summary",
  "version": "0.1.0",
  "entry": "index.html"
}
```

| Field | Meaning |
| --- | --- |
| `aap` | The version of this spec that the file follows |
| `id` | The builder's short name for the artifact. It is not unique across runtimes |
| `name`, `description` | Text for people |
| `version` | The builder's label. The runtime keeps its own revision number |
| `madeBy` | Who made it. This is a claim, not proof |
| `entry` | The file to open first |
| `restricted` | `true` if the owner does not want code or other people's records copied |
| `requires` | Optional runtime features that the artifact cannot work without |
| `collections` | The records it stores. See section 5 |

There is no field for who can see the artifact, because the builder does not decide that. Other fields are refused, except names that start with `x-`.

- **DESC-1** A description MUST match the JSON Schema. A runtime MUST refuse one that does not, with `invalid_description`.
- **DESC-2** The runtime MUST list the problems it found, each with a path and a message, so that a builder can fix them.
- **DESC-3** `entry` MUST name a file that is in the artifact.
- **DESC-4** Every name in `required` MUST be defined in the `properties` beside it.
- **DESC-5** Every field in `unique` MUST be a required top-level field of type string, integer or boolean. `$author` is also allowed.
- **DESC-6** Anyone who can update or delete a record MUST also be able to read it. A group in `update` or `delete` is covered if `read` lists it or a lower role. `author` is covered by `author` or `viewer`.
- **DESC-7** `unique` MUST include `$author`, unless everyone who can create records in the collection can also read all of them. Otherwise a duplicate error could reveal a hidden record.
- **DESC-8** A runtime MUST refuse an artifact that requires a feature it lacks, with `unsupported`.
- **DESC-9** File paths MUST be relative, use `/`, and never contain `.` or `..` as a part. Two files MUST NOT have the same path.
- **DESC-10** The runtime MUST return the description as it was installed, so that people can see whether an artifact is restricted.
- **DESC-11** An artifact MUST NOT contain secrets, such as database keys. _(Not testable: a runtime cannot recognize every secret inside code.)_
- **DESC-12** A runtime MUST NOT present `madeBy` as verified. _(Not testable: this concerns what a runtime shows on screen.)_
- **DESC-13** If a runtime offers a way to copy an artifact's code or other people's records to someone other than the owner, it MUST NOT do so for a restricted artifact. _(Not testable: this version defines no such feature.)_
- **DESC-14** A runtime MUST accept an artifact whose files add up to 25,000,000 bytes, not counting `aap.json`. Text counts as UTF-8, and a file sent as Base64 counts by its own size. The runtime MAY refuse more, with `limit_exceeded`.

## 3. Messages and sessions

Messages are [JSON-RPC 2.0](https://www.jsonrpc.org/specification) requests, responses and notifications. Batches are not used. This spec does not say how messages are carried.

There are two surfaces:

| Surface | Used by | Methods |
| --- | --- | --- |
| Artifact | Artifact code | `runtime/info`, `identity/*`, `storage/*` |
| Owner | The runtime's own interface or a trusted tool | `artifacts/*`, `sharing/*`, `records/*`, `export/*` |

They are separate because artifact code acts with the power of whoever opened it. If sharing were on the artifact surface, a malicious artifact could make itself public as soon as its owner opened it.

- **SES-1** The runtime MUST fix a session's person, surface and artifact when it opens the session. Nothing in a message can change them.
- **SES-2** A session MUST NOT offer methods of the other surface. Calling one returns `method_not_found`.
- **SES-3** The runtime MUST check permission on every call, using the person's access at that moment. An open session keeps no access that was taken away.
- **SES-4** The runtime MUST refuse a call with an unknown or badly typed parameter, with `invalid_params`.
- **SES-5** An error response MUST follow JSON-RPC and have `error.data.code` set to a code from the table below.
- **SES-6** To anyone without access, an artifact MUST look as if it does not exist: the runtime returns the same error in both cases.

### Error codes

| `data.code` | JSON-RPC `code` | Meaning | Extra fields in `data` |
| --- | --- | --- | --- |
| `invalid_request` | -32600 | Not a valid request | |
| `method_not_found` | -32601 | No such method on this surface | |
| `invalid_params` | -32602 | Wrong parameters | |
| `internal` | -32603 | The runtime failed | |
| `not_signed_in` | -32001 | The call needs a signed-in person | |
| `forbidden` | -32002 | Not allowed for this person | |
| `not_found` | -32003 | It does not exist, or this person may not know that it does | |
| `conflict` | -32004 | Based on an old version | `latest` |
| `duplicate` | -32005 | Breaks a `unique` rule | `fields` |
| `invalid_record` | -32006 | The data does not match the collection's schema | `problems` |
| `invalid_description` | -32007 | The description or files are not valid | `problems` |
| `incompatible` | -32008 | New code does not fit the stored records | `problems` |
| `approval_required` | -32009 | New code loosens access | `changes` |
| `limit_exceeded` | -32010 | Too large, or too many | |
| `unsupported` | -32011 | The runtime lacks this feature | |

An error from `storage/batch` can also have `index`, the position of the change that failed.

The TypeScript types in `packages/interface` describe the parameters and result of every method. Where the types and this text differ, this text applies.

### `runtime/info`

Returns the spec version (`aap`) and the optional features that the runtime offers (`features`). The only optional feature in this version is `storage.watch`.

- **SES-7** `runtime/info` MUST list every optional feature that the runtime offers, and no others.

## 4. Identity

An artifact can ask who is using it. It never learns how that person signed in.

- `identity/me` returns `user`, with an `id` and `name`, the person's `role`, and `readOnly`. For someone without an account, `user` is `null`. `readOnly` lets a page hide buttons that would not work.
- `identity/users` takes up to 100 user IDs and returns the `id` and `name` of each person it can find.

Rules:

- **IDN-1** A runtime that lets more than one person sign in MUST use OpenID Connect. It MUST validate each ID token as [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html) requires, including its signature, issuer, audience and expiry.
- **IDN-2** The runtime MUST identify a person by issuer and subject together. The same pair is always the same user. Different pairs are different users, even with the same email address.
- **IDN-3** On the artifact surface, the runtime MUST NOT reveal tokens, keys, email addresses, or a person's issuer or subject.
- **IDN-4** `name` MUST come from the provider's `name` claim. If there is none, the runtime uses a neutral name and MUST NOT use the email address.
- **IDN-5** `identity/me` MUST describe the person whose session it is.
- **IDN-6** `identity/users` MUST leave out people who have never had a role in the artifact or written in it.
- **IDN-7** The runtime MUST protect the sign-in flow itself, for example with `state`, `nonce` and PKCE. _(Not testable: the tests start from a finished ID token, because every provider has its own sign-in pages.)_
- **IDN-8** `readOnly` in `identity/me` MUST be `true` for a person who may change nothing because of PER-5 or PER-9, and `false` for everyone else.

A runtime used by one person on their own computer MAY use a single local account with no sign-in provider.

## 5. Storage

An artifact stores JSON records in named collections. The description lists each collection:

```json
{
  "votes": {
    "schema": {
      "type": "object",
      "properties": {
        "pollId": { "type": "string", "maxLength": 128 },
        "choice": { "type": "string", "maxLength": 100 }
      },
      "required": ["pollId", "choice"]
    },
    "unique": ["$author", "pollId"],
    "access": {
      "read": ["author"],
      "create": ["viewer"],
      "update": ["author"],
      "delete": ["author"]
    }
  }
}
```

`schema` uses a small part of [JSON Schema](https://json-schema.org/draft/2020-12). Fields that it does not define are refused, at every level. `unique` means that no two records can have the same values for all of the listed fields. Here, each person gets one vote per poll.

### Records

A record has this shape ([record.schema.json](schema/record.schema.json)):

```json
{
  "id": "0193f5c2-7c1e-7a40-9f0e-3b1d5a7c9e21",
  "version": 2,
  "author": "user_a",
  "createdAt": "2026-12-23T17:00:00.000Z",
  "updatedBy": "user_a",
  "updatedAt": "2026-12-23T17:05:00.000Z",
  "data": { "pollId": "p1", "choice": "Soup" }
}
```

- **STO-1** The runtime MUST set every field except `data`. A call that tries to supply one is refused.
- **STO-2** Record IDs MUST be unique and never used again. They SHOULD be unique across all runtimes, such as UUIDs.
- **STO-3** `version` MUST start at 1 and grow by 1 with each update.
- **STO-4** `createdAt`, `updatedAt`, `author` and `updatedBy` MUST come from the runtime's clock and the session's person. Times are in UTC with milliseconds, and `updatedAt` is never earlier than `createdAt`.
- **STO-5** The runtime MUST refuse data that does not match the schema, with `invalid_record` and a list of problems. Nothing is saved.
- **STO-6** The runtime MUST refuse `null`, text with the character U+0000, and text that is not valid Unicode.
- **STO-7** The runtime MUST refuse a value for an `integer` field that is outside ±(2^53 − 1).
- **STO-8** The runtime MUST accept data of up to 100,000 bytes, measured as UTF-8 JSON without extra spaces. It MAY refuse more, with `limit_exceeded`.
- **STO-9** The runtime MUST support at least 10,000 records in a collection.
- **STO-10** A collection that the description does not list MUST give `not_found`.

The order of fields inside `data` is not kept.

### `storage/get`

- **STO-11** Returns one record. If the person may not read it, the runtime MUST return the same `not_found` error as for a record that does not exist.

### `storage/list`

| Parameter | Meaning |
| --- | --- |
| `collection` | Required |
| `where` | Field values that must be equal. All must match |
| `orderBy` | `field` and `direction`, which is `asc` or `desc`. The default is `$createdAt`, `asc` |
| `range` | `gt`, `gte`, `lt` or `lte`, applied to the `orderBy` field |
| `limit` | 1 to 100. The default is 50 |
| `cursor` | The `nextCursor` of the page before |

`where` accepts top-level fields of type string, integer, number or boolean, and `$author`. `orderBy` accepts top-level fields of type string, integer or number, and `$createdAt` and `$updatedAt`.

- **STO-12** The runtime MUST return only records that the person may read, and leave out others without an error.
- **STO-13** `where` and `range` MUST be applied exactly. A record without the field never matches.
- **STO-14** Text MUST be ordered by Unicode code point, and numbers by value.
- **STO-15** Records without the `orderBy` field MUST come last, in both directions.
- **STO-16** Records with equal values MUST be ordered by `id`, ascending, by code point.
- **STO-17** Following `nextCursor` to the end MUST return each matching record exactly once, if no matching record changes in the meantime. A cursor used with different parameters is refused with `invalid_params`.

### `storage/create`

Takes `collection`, `data` and an optional `retryKey` of up to 128 characters.

- **STO-18** If the same person already created a record in the collection with the same `retryKey`, and it still exists, the runtime MUST return that record as it is now and create nothing.
- **STO-19** The runtime MUST enforce `unique` on create and update, also when calls arrive at the same time. It returns `duplicate`.

An artifact SHOULD use a new random `retryKey` for each thing the person saves, and send the same key again if it did not get an answer.

### `storage/update`

Takes `collection`, `id`, `version` and `changes`. `changes` is a [JSON Merge Patch](https://www.rfc-editor.org/rfc/rfc7396): fields that it leaves out stay as they are, and `null` removes a field. A page running old code therefore cannot erase fields that newer code added.

- **STO-20** The runtime MUST apply `changes` as a JSON Merge Patch, then check the result against the schema.
- **STO-21** If `version` is not the record's current version, the runtime MUST change nothing and return `conflict` with the current record in `latest`. If several updates name the same version, exactly one succeeds.

### `storage/delete`

Takes `collection`, `id` and `version`.

- **STO-22** The runtime MUST check `version` in the same way as for an update. After a delete, the record is gone from every call and from later exports.

Records that point to a deleted record are not deleted. The artifact has to cope with that.

### `storage/batch`

Saves several changes together, such as a block of cells that someone pasted. It takes `changes`, a list of 1 to 100, and an optional `retryKey` of up to 128 characters. The changes can be in any of the artifact's collections:

```json
{
  "retryKey": "5f0c",
  "changes": [
    { "action": "create", "collection": "cells", "data": { "cell": "A1", "text": "Tea" } },
    { "action": "update", "collection": "cells", "id": "0193f5c2-7c1e-7a40-9f0e-3b1d5a7c9e21", "version": 2, "changes": { "text": "4" } },
    { "action": "delete", "collection": "comments", "id": "0193f5c2-7c1e-7a40-9f0e-3b1d5a7c9e22", "version": 1 }
  ]
}
```

It returns `records`, with one entry for each change in the same order: the record as saved, or `null` for a delete.

- **STO-28** The runtime MUST save all of the changes or none of them. Nobody can ever read a part of them.
- **STO-29** The runtime MUST apply the changes in order. Each one follows every rule of `storage/create`, `storage/update` or `storage/delete`, and sees the result of the changes before it.
- **STO-30** If a change fails, the runtime MUST return the error of the first one that failed, with its position in `index`, counted from 0.
- **STO-31** The runtime MUST refuse a batch that updates or deletes the same record more than once, with `invalid_params`.
- **STO-32** The runtime MUST accept a batch whose `changes` have up to 1,000,000 bytes, measured as UTF-8 JSON without extra spaces. It MAY refuse more, with `limit_exceeded`.
- **STO-33** If the same person already saved a batch in the artifact with the same `retryKey`, the runtime MUST change nothing and return the records of that batch as they are now, with `null` for any that are gone or that the person may no longer read. It MUST remember a batch for at least 24 hours. A batch that failed is not remembered.

The keys of `storage/batch` and `storage/create` are separate.

### Order of checks

- **STO-23** For update and delete, the runtime MUST check in this order: whether the person may read the record (`not_found`), whether they may change it (`forbidden`), the version (`conflict`), then the new data (`invalid_record`, `duplicate`).

### `storage/watch`

This is optional. An artifact asks to watch a collection. From then on, the runtime sends a `storage/changed` notification when something in it changes, and the artifact lists again. Several changes MAY share one notification. Without this feature, an artifact can list every few seconds.

- **STO-24** A runtime without the feature MUST answer `storage/watch` with `unsupported`.
- **STO-25** A runtime with the feature MUST send a notification after a record that the person may read is created, updated or deleted.
- **STO-26** The notification MUST contain only the collection's name.
- **STO-27** The runtime MUST NOT send a notification because of a record that the person may not read.

## 6. Permissions

### Groups

| Group | Who is in it |
| --- | --- |
| `viewer` | Everyone who can open the artifact |
| `contributor` | Contributors and the owner |
| `owner` | The owner |
| `author` | The person who created the record, whatever their role is now |

Each role includes the ones above it in this table. `author` is not a role. An empty list means nobody.

- **PER-1** The runtime MUST allow an action only to people in the groups that the description lists for it.
- **PER-2** A new artifact MUST be private: only its owner can open it.
- **PER-3** Only the owner can share the artifact, make it public, change its code, delete it, delete other people's records on the owner surface, or export everything. The runtime MUST refuse others who have access, with `forbidden`.
- **PER-4** The runtime MUST NOT make an artifact public, or give anyone access, unless the owner chose it.
- **PER-5** A person without an account MUST be able to read a public artifact as a viewer, MUST NOT open one that is not public, and MUST NOT create, update or delete anything.
- **PER-6** A signed-in person without a role of their own MUST have the `viewer` role in a public artifact.
- **PER-9** That person MUST NOT create, update or delete anything, not even records that they created earlier, unless the owner turned on `publicWrite`. If it is on, they MUST be able to do what the description allows viewers and authors to do, and no more.
- **PER-10** `publicWrite` MUST be off unless the owner's last `sharing/setPublic` turned it on.

The description says what viewers may do, and its author may be an AI. The owner decides whether that also holds for strangers. People whom the owner gave a role are not affected.

### Sharing

- `sharing/get` returns the owner, `public`, `publicWrite`, and the members.
- `sharing/grant` gives a `user` the role `viewer` or `contributor`, or changes it.
- `sharing/revoke` takes a person's role away.
- `sharing/setPublic` takes `public` and an optional `publicWrite`, which is `false` if it is left out. `publicWrite` without `public` is refused with `invalid_params`.

Before a tool turns on `publicWrite`, it SHOULD show the owner what the description would let strangers do.

- **PER-7** `sharing/grant` and `sharing/revoke` MUST NOT change the owner's role.

### Owner's deletion

`records/delete` takes `artifact`, `collection`, `id` and `version`. It lets the owner remove any record, for example spam, even if the description does not let the owner do so through artifact code.

- **PER-8** `records/delete` MUST work on every record in the owner's artifact, and check `version` like `storage/delete`.

## 7. Installing and changing an artifact

- `artifacts/install` takes a `description` and `files`, and returns the installed artifact's ID and `revision` 1. Anyone signed in can install. They become the owner.
- `artifacts/get` returns the description, revision and the person's role to anyone with access.
- `artifacts/update` takes `artifact`, `baseRevision`, `description`, `files` and an optional `approve`. It replaces the description and all files.
- `artifacts/delete` takes `artifact` and `baseRevision`. It removes the artifact for good.

- **CHG-1** An update or deletion based on an old revision MUST be refused with `conflict`, and `latest` holds the current revision and description.
- **CHG-2** Before an update, the runtime MUST check every stored record against the new description. If any record would break its schema or `unique` rule, or its collection is gone, the runtime refuses with `incompatible` and a list of problems.
- **CHG-3** A refused update MUST change nothing.
- **CHG-4** A successful update MUST leave every stored record exactly as it was.
- **CHG-5** An update MUST NOT change the description's `id`. The runtime refuses it with `incompatible`.
- **CHG-6** If an update lets a new group do something in an existing collection, the runtime MUST refuse it with `approval_required`. `changes` lists each `collection`, `action` and the `groups` added. The update succeeds only if `approve` holds the same list. If nothing gets looser, `approve` is ignored.

- **CHG-7** After a deletion, the artifact's code, sharing and records MUST be gone from every call, for everyone and in sessions that are already open. It looks as if the artifact never existed, and its ID is never used again.
- **CHG-8** A deletion MUST NOT change any other artifact, or remove anyone's account.

A tool that sends `approve` SHOULD first show the list to the owner and get their agreement.

Deleting an artifact also deletes what other people wrote in it, and they can no longer export it. A tool SHOULD say so, and offer an export, before it sends `artifacts/delete`. These rules do not cover copies outside the calls, such as backups.

A field that is in use can never be removed. To retire one, keep it and set `deprecated` to `true`.

## 8. Export

An export is one JSON object ([export.schema.json](schema/export.schema.json)).

- `export/mine` returns the records that the person created, as they are now. It leaves out records that the person only edited. In a shared spreadsheet with a record for each cell, a cell belongs to whoever filled it in first. A runtime SHOULD say this where it offers the export.
- `export/all` returns everything: code, description, sharing, people and all records.

Everything includes records that only their author can read. "Private" in this spec means hidden from other people who use the artifact, not from the owner. Whoever operates the runtime can also read stored data.

- **EXP-1** Anyone signed in MUST be able to export the records they created, restricted or not, for as long as the artifact exists. This stays true after they lose access.
- **EXP-2** `export/mine` MUST NOT include other people's records, or the artifact's code, sharing or people. If the person has no access and created nothing, it returns `not_found`.
- **EXP-3** The owner MUST be able to export everything, restricted or not.
- **EXP-4** An export MUST match its JSON Schema, and hold each record exactly as it is stored.
- **EXP-5** `people` in a full export MUST list everyone named in the records and sharing, with their issuer and subject if they signed in through a provider. A later runtime needs this to match people. It is personal data, so the owner should handle it with care.

An export does not keep retry keys.

## 9. Isolation

These rules are for runtimes that show artifacts. Artifact code runs in a place that the runtime controls, such as a sandboxed frame.

- **SEC-1** A runtime MUST isolate artifacts from each other and from itself. Artifact code can reach the runtime only through its session.
- **SEC-2** A runtime MUST block artifact code from all other network access. This includes requests, going to another address, opening windows, WebRTC, and connections that a browser opens early.
- **SEC-3** A runtime MUST NOT run an artifact's code anywhere that lacks this protection, such as when someone opens a file's address directly.

Without SEC-2, an artifact could send every record that it can read to someone else.

Browsers differ. A sandboxed frame with a Content-Security-Policy is not enough for SEC-2: it does not stop WebRTC, and a browser may connect to an address before it refuses to go there. The [Connection-Allowlist](https://wicg.github.io/connection-allowlists/) header closes these gaps in browsers that have it. In any other browser, a runtime SHOULD warn people before they use an artifact.

## 10. Artifacts in a browser

These rules are for runtimes that show HTML artifacts. They let the same page work in every such runtime.

The artifact's `entry` runs in a frame. It sends each message to the window around it, and receives answers and notifications as message events from that window:

```js
addEventListener("message", (event) => {
  if (event.source === window.parent) console.log(event.data.result);
});
window.parent.postMessage({ jsonrpc: "2.0", id: 1, method: "identity/me" }, "*");
```

- **WEB-1** The runtime MUST accept messages in this way as soon as the artifact's code runs, and send answers and notifications back as objects, not text.
- **WEB-2** The runtime MUST let an artifact use inline scripts and styles, and load its own scripts, styles and images by relative path.
- **WEB-3** The runtime MUST ignore messages from any other window, including frames inside the artifact.
- **WEB-4** The runtime MUST let an artifact do the following, which 3D models and other heavy content need. None of it reaches the network, and SEC-2 applies inside it too:
  - read its own files by relative path with `fetch`
  - read `blob:` addresses that it made itself, with `fetch`
  - compile and run WebAssembly
  - start a worker from a `blob:` address that it made itself

A worker cannot start from one of the artifact's files directly, because the frame has no origin of its own. The artifact can read the file and start the worker from a `blob:` address.

An artifact has no cookies or browser storage, and cannot open windows or dialogs. It should not rely on them.
