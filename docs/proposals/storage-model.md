# Storage model: design proposal

Status: approved by Deependra on December 24, 2026, including all three recommended decisions. The spec is now the source for exact rules.

## The proposal in short

Keep JSON records in named collections, but make the contract much stronger than the first draft. One principle decides what goes in:

> **The runtime does only what untrusted code cannot do for itself. The artifact does everything else.**

Artifact code can be modified, runs on many devices at once, and is rewritten by different AIs. So it cannot be trusted with authorship, privacy, uniqueness, conflict detection or keeping data valid. The runtime owns those. The artifact can do its own totals, grouping, searching and joining.

This keeps the six calls. It adds five guarantees that the first draft lacked:

1. **Old code cannot erase new data.** An update sends only what changed.
2. **Stored records always match the description.** A code change that would break existing data is refused.
3. **Retrying a save does not create duplicates.**
4. **"One per person" can be enforced,** for votes, RSVPs and scores.
5. **Records can be visible only to their author.**

## What it has to serve

The standard is for everyone, so I tested the design on paper against five kinds of artifact, not just the demo.

| Artifact | What it needs from storage | Hardest part |
| --- | --- | --- |
| Project update page | Shared posts and comments | Trusted authors, clashing edits |
| Personal tracker | Private entries, date ranges | One entry per day, privacy when shared |
| Turn-based game | Shared board, scores | Two players moving at once |
| Poll or sign-up sheet | One answer per person | Someone voting twice |
| Team tool, such as approvals | Different people control different facts | A requester approving their own request |

It also has to work for four groups: people who never see code, the AIs that write it, runtimes of any size, and companies. Three consequences follow:

- The safe choice is the default, because many owners will never read the rules.
- Errors say exactly what was wrong, so an AI can fix its own code.
- It must run on one laptop with one person, as well as on a hosted service.

## Options considered

| Option | Strength | Why not |
| --- | --- | --- |
| Key and value | Simplest | No list, structure or per-record permissions |
| One document per artifact | Easy to save and move | Any two people editing will clash |
| SQL for each artifact | Most powerful, and AIs write it well. ChatGPT Sites [offers a D1 database](https://learn.chatgpt.com/docs/sites.md) | Safe per-person rules on SQL written by untrusted code are very hard, and it ties the standard to SQL databases |
| Append-only log of events, similar to [webxdc](https://webxdc.org/docs/spec/sendUpdate.html) updates | Full history, good offline | Each artifact must rebuild its state from the log, and deleting and permissions are hard |
| Automatic merging (CRDTs) | Best for live editing and offline | It merges clashes, while your rule is to reject them. Permission checks are also harder |
| **JSON records in collections** | Clear unit for author, version and permission. Fits relational and document databases | Needs exact rules to behave the same everywhere. This proposal supplies them |

Claude's artifact database is also built on documents in collections, so the shape is familiar to at least one AI tool.

## The design

### The record

```json
{
  "id": "0193f5c2-7c1e-7a40-9f0e-3b1d5a7c9e21",
  "version": 2,
  "author": "user_a",
  "createdAt": "2026-12-23T17:00:00.000Z",
  "updatedBy": "user_a",
  "updatedAt": "2026-12-23T17:05:00.000Z",
  "data": { "text": "Lease signed", "status": "on-track" }
}
```

The artifact controls only `data`. The runtime sets the rest and rejects any attempt to supply it. IDs are globally unique, so records from two runtimes will not collide later.

### The six calls

| Call | Rule |
| --- | --- |
| `get` | Returns the record, or `not_found`. A record you may not read also gives `not_found`, so its existence does not leak |
| `list` | Returns only records you may read. Filter by equal values, plus a range on the field you sort by. Pages of up to 100 |
| `create` | Takes `data` and an optional retry key. Repeating a call with the same key returns the first record |
| `update` | Takes the version you started from and only the changes. If the version is old, it returns `conflict` and the latest record |
| `delete` | Also takes a version, so you cannot delete something you have not seen change. The data is really removed |
| `watch` | Optional. Says "this collection changed" and nothing more. The artifact then calls `list` again |

`watch` carries no data, so it cannot bypass permissions. A runtime without it can be checked with `list` every few seconds.

### Updates send changes, not whole records

This matters most for your ChatGPT demo:

1. Claude's page saves `text` and `status`.
2. ChatGPT adds a `dueDate` field.
3. A teammate still has the old page open and edits the text.

If an update replaced the whole record, step 3 would silently erase `dueDate`. Sending only changes keeps it. This uses an existing standard, [JSON Merge Patch](https://www.rfc-editor.org/rfc/rfc7396). In that format `null` means "remove this field", so `null` is not allowed as a stored value.

Two people changing different fields of one record still conflict, as your rule requires. The later SDK can make the retry easy.

### Structure can only grow

When new code is installed, the runtime checks the new description against every stored record. If any record would become invalid, the update is refused with a list of the problems.

- **Always fine:** new collections, new optional fields, looser limits.
- **Fine if all existing records pass:** new required fields, tighter limits, new "one per person" rules.
- **Refused:** removing or retyping a field that is in use. Mark it `deprecated` and add a new one instead.

The catch is that old fields stay in the description. In return, no AI can break saved data by changing the code.

### Permissions

Each collection lists who may do each action: `viewer`, `contributor`, `owner` or `author`.

```json
"collections": {
  "votes": {
    "schema": {
      "type": "object",
      "properties": {
        "pollId": { "type": "string", "maxLength": 64 },
        "choice": { "type": "string", "maxLength": 100 }
      },
      "required": ["pollId", "choice"]
    },
    "unique": ["$author", "pollId"],
    "access": {
      "read": ["author"],
      "create": ["contributor"],
      "update": ["author"],
      "delete": ["author"]
    }
  }
}
```

- `unique` here means one vote per person per poll. It covers "one entry per day" in the same way.
- `read: ["author"]` hides a record from everyone else using the artifact.
- Anyone allowed to update or delete must also be allowed to read. A conflict therefore never reveals a hidden record.
- A description that breaks these rules is invalid and cannot be installed.

There are no per-field permissions. If different people control different facts, use two collections. For example, `requests` can be created by contributors, and `approvals` only by the owner.

### Rules that make databases agree

| Topic | Rule |
| --- | --- |
| Text sorting | By Unicode code point, not by local language |
| Missing values | Last, whichever way you sort |
| Ties | Broken by record ID, so paging does not skip or repeat unchanged records |
| Numbers | Whole numbers up to 2^53 − 1. Store money in cents |
| Text | Valid Unicode, without the zero character |
| Field names | Letters, digits and underscore, starting with a letter |
| Field order | Not preserved |

One downside: "é" sorts after "z". An artifact that wants language-aware order sorts its own results.

### Limits

My starting points are 100 KB per record and at least 10,000 records per collection that every runtime must support. These are guesses, not measurements.

## What I tested

I ran a throwaway script on SQLite, PostgreSQL 17 and MongoDB 8. It is not in the repo and is not the start of the runtime.

**Without shared rules, the databases disagreed:**
- PostgreSQL, set to US English order, sorted the same text differently from SQLite and MongoDB.
- PostgreSQL put missing values last. The other two put them first.
- PostgreSQL refused text containing a zero character, and also refused broken Unicode. MongoDB silently changed the broken Unicode.
- PostgreSQL changed the order of fields.

**With the proposed rules, all three behaved the same:**

| Check | Result on all three |
| --- | --- |
| 20 writers updating the same version | 1 succeeded, 19 got a conflict with the latest record |
| 20 writers adding to a counter, with retries | Final count 20, none lost |
| 10 simultaneous votes by one person | 1 stored |
| 10 retries of one save | 1 record |
| An update that omits an unknown field | The field was kept |
| A delete based on an old version | Refused |
| Sorting and paging | Same order at every page size tried |

This is early evidence for your open question about relational and document databases.

**Not tested:** permissions, checking old records when code changes, `watch`, speed, large collections, and several SQLite processes at once. Plain files should work for one process with a lock, but I have not tried it.

## What it deliberately cannot do

- **Change several records as one step.** Data that must change together belongs in one record, such as a whole game board. A stock transfer between two records is not safe in version one. MongoDB also [does not support this on a standalone server](https://www.mongodb.com/docs/manual/core/transactions-production-consideration.md). An all-or-nothing group of writes can be added later as a new call without breaking anything.
- **Live play or typing together.** Those need a different channel.
- **Prove a score was earned.** It proves only who sent it.
- **Store images or files.** They need their own design.
- **Clean up linked records.** Deleting an update leaves its comments, and the page must cope with that.
- **Undo or show history.**

## Conflicts with the docs

I found no conflict with a "Decided" item. It changes the "Proposed" model in four places:

- `fields` becomes a small part of JSON Schema.
- Updates send changes only.
- Deletes also check the version.
- `watch` is a signal only.

It also reverses one of my earlier suggestions, which was to leave author-only records for later. Private entries matter to ordinary people using a tracker or poll, and artifact code cannot enforce them.

## Decisions for Deependra

**1. Approve this model as the basis for the spec?** Recommended: yes.

**2. Can the owner see author-only records in a full export?** Recommended: yes.
- **Yes:** a full export really is full, and moving an artifact later loses nothing. "Private" then means private from other users, not from the owner, and the spec must say so plainly.
- **No:** people get stronger privacy from the owner, but the owner's export is incomplete and moving later could lose data.
- Either way, whoever operates the runtime could technically read the data, because it is not encrypted from them.

**3. Leave out changing several records as one step?** Recommended: yes for version one, and revisit it if a real artifact needs it.
