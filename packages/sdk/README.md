# SDK

Building blocks for the code of an artifact, so that nobody has to write the protocol's messages by hand. It is one JavaScript file without dependencies.

An artifact cannot load anything from the network, so each artifact carries its own copy, `sdk.js`.

## Start

```sh
npm run artifact -- new ../team-list --name "Team list"  # a small working artifact
npm run artifact -- check ../team-list                   # says what is wrong with aap.json and the files
AAP_LOCAL_NAME="Your name" npm start                     # open http://localhost:4600 and choose the folder
```

Then change `aap.json`, which says what is stored and who may do what, and `app.js`, which is the artifact's code.

## Use

```js
import { connect } from "./sdk.js";

const artifact = connect();
const notes = artifact.collection("notes"); // listed in aap.json

const { user, role, readOnly } = await artifact.me(); // user is null for someone who is not signed in

const live = artifact.live(["notes"], async () => {
  const { records } = await notes.list({ orderBy: { field: "$createdAt", direction: "desc" }, max: 100 });
  const names = await artifact.names(records.map((note) => note.author));
  show(records, names); // your own function
}, (error) => console.error(error));

const note = await notes.create({ text: "Hello" });
const newer = await notes.update(note, { text: "Hello again" });
await notes.delete(newer);
```

| Function | What it does |
| --- | --- |
| `artifact.me()` | Who is using the artifact, their role, and `readOnly`: whether to hide everything that changes something |
| `artifact.names(ids)` | The names of people, as a `Map` by ID |
| `artifact.live(collections, load, onError)` | Runs `load` now and after every change. Returns `refresh()` and `stop()` |
| `artifact.collection(name)` | `get`, `list`, `create`, `update` and `delete` for one collection |
| `artifact.batch(changes)` | Saves 1 to 100 changes together, or none of them |
| `artifact.call(method, params)` | Any call in the [spec](../../spec/aap.md) |

To save several things that belong together, use `batch`:

```js
const [made, changed] = await artifact.batch([
  { action: "create", collection: "notes", data: { text: "Hello" } },
  { action: "update", collection: "notes", id: note.id, version: note.version, changes: { text: "Moved" } },
  { action: "delete", collection: "notes", id: old.id, version: old.version },
]);
```

If one change fails, nothing is saved, and `error.index` is its position in the list.

A record has `id`, `version`, `author`, `createdAt`, `updatedBy`, `updatedAt` and `data`. Your own fields are in `data`.

## When something goes wrong

Every function fails with an `ArtifactError`. Its `code` is one from the [spec](../../spec/aap.md#error-codes), or `no_answer` or `no_runtime`. These need a decision from your code:

- **`conflict`**: someone changed the record first. `error.latest` is the record as it is now. Show it, and let the person decide.
- **`no_answer` after `create` or `batch`**: the SDK already tried three times without saving twice. To let the person try again, make a key with `newKey()`, and pass the same one as `retryKey` until it succeeds.
- **`no_answer` after `update` or `delete`**: it may or may not have worked. Read the record again.

## What to know before writing an artifact

- Set text from people with `textContent`, never `innerHTML`.
- Hiding a button is only for convenience. The access rules in `aap.json` are what protects data.
- Nothing from the network works: no CDN, web fonts, outside images or APIs. Put every file in the folder.
- Cookies, `localStorage`, `alert`, `confirm`, pop-ups and links to other sites do not work either.

## Changing the SDK

Edit `src/index.ts`, then run `npm run build:sdk`, which updates the copies in this repo. `npm test` fails if a copy is out of date. An artifact elsewhere gets the new copy with `npm run artifact -- update-sdk <folder>`.
