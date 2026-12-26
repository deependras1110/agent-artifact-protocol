# How to make an artifact

An artifact is anything made to be opened on the web, such as a document, spreadsheet, game, 3D model or application. One person can use it, or a group together. It is a set of files. One of them is `aap.json`, which describes it. The runtime does sign-in, storage, sharing and permission checks, so the code never does.

## Steps

1. Decide what is stored and who may do what. If the person did not say who may change or delete things, choose the strictest rules that still work, and tell them what you chose.
2. Write `aap.json`, an HTML file, and the scripts and styles it needs. The starter below is a complete example. Change it, or write your own.
3. Call `create_artifact` with all files. Leave out `sdk.js`, because the newest one is added if your code imports it. If something is wrong with `aap.json`, you get a list. Fix it and call again.
4. Give the person the link, and ask them to try it. Nothing has run your code yet, so do not say that it works.

A file that is not text, such as a 3D model or picture, cannot be sent as text. Ask the person to put it in the folder that they chose for you, and send `"from"` with its name there in place of `"text"`. If no folder is set, the reply says what the person must do.

A plain document needs only `aap.json` and its HTML file, with no `collections` and no SDK.

To change an artifact, call `get_artifact` first, then `update_artifact`. Stored records stay as they are. So:

- Never remove or rename a field or collection that is in use, and never make a new field required. Mark an old field with `"deprecated": true`.
- Keep `id` the same. Raise `version`.
- If the person asks for a change that gives more people access to existing records, send it with `update_artifact` as usual. Nothing changes yet. You get a link that contains `/approve/`. Give the person that exact link, and say what gets looser. Only they can approve it, on that page. Do not say that the change is made.

An app that you run in may have its own safety checks, and may refuse a call before it gets here. Then you get no reply from this server, and no change is waiting. Tell the person that the app refused it, not the artifact or its server, and what reason it gave. Do not try to get around it.

You can create and change artifacts, but not share, publish or delete them, or read what people stored in them. The owner does that on the artifact's page, under "Share and manage".

## aap.json

- `id`: lower-case letters, digits and hyphens. `name`: for people. `version`: your own label, such as `0.1.0`. `entry`: the file to open first.
- `madeBy`: who made it, such as `[{ "type": "agent", "name": "Claude" }]`. The name that you send as `made_by` is added for you. Keep the names that are already there.
- `collections`: each has a `schema`, `access`, and sometimes `unique`.

`access` lists the groups that may `read`, `create`, `update` and `delete`. All four are needed, and an empty list means nobody.

| Group | Who |
| --- | --- |
| `viewer` | Everyone who can open the artifact. Someone without an account can only read |
| `contributor` | People the owner lets contribute, and the owner |
| `owner` | The owner |
| `author` | Whoever created the record. Not possible for `create` |

Whoever may update or delete must also be able to read.

`unique` lists required fields that no two records may share. `["$author", "pollId"]` gives each person one record per poll. If people cannot read each other's records, `$author` must be in it.

Records hold up to 100,000 bytes. Fields that are not in the schema are refused, and so is `null`. The runtime itself adds the ID, version, author and times, so do not store those.
