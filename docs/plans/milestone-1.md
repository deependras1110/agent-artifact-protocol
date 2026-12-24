# Milestone 1: review, questions and plan

Status: approved by Deependra on December 24, 2026, with every recommendation except the audience, which is everyone.
Updated December 24, 2026: question 2 is answered, and question 1 now points to the [storage proposal](../proposals/storage-model.md).
Sources: [overview.md](../overview.md) and private planning notes, called "the handoff" below. Outside sources were checked on December 24, 2026.

## 1. The project in under 10 lines

1. AAP is an open standard for artifacts: the documents, games and small apps that AI tools make.
2. It has three roles. A builder makes the artifact, the artifact says what it needs, and a runtime opens it.
3. The problem it solves is that there is no shared way to build these. Hard sharing and moving are results of that.
4. The artifact is untrusted. It asks the runtime for data and identity, and never sees a database or a key.
5. The runtime records author, time and version, enforces permissions, and rejects updates based on old versions.
6. Version one covers description, storage, identity and basic permissions, with artifacts private by default.
7. It reuses existing standards, such as OpenID Connect, and depends on no vendor or database.
8. Its strongest value is what an AI cannot recreate: trusted identity, authorship and enforced permissions.
9. Milestone 1 is the spec, a typed interface, conformance tests and a small SQLite runtime that passes them.

## 2. Contradictions, gaps and weak ideas

### Conflicts with decided items or your rules

**A. The description file can declare who sees the artifact.** The draft has `"visibility": "private"`. The builder writes that file, and the builder is untrusted. A file that said `"public"` would conflict with "private until the owner shares it". Fix: remove the field. The runtime holds sharing.

**B. "Any runtime can run the tests" conflicts with a TypeScript-only interface.** A runtime written in Go or Python cannot implement a TypeScript type. The interface needs a language-neutral form underneath (question 5).

**C. Version one covers four parts, but the requirements cover six.** Isolation (requirement 5) and export (requirement 6) are required, yet neither is among the four parts. Isolation also cannot be tested until a runtime displays an artifact, and milestone 1 has no such runtime (question 8).

**D. The name is not just similar to another project's.** Pavel Luzanov's project has [exactly the same name](https://github.com/gitpash/agent-artifact-protocol). It also uses the short form AAP and an `.aap/` folder. The name is decided, so I am only flagging it. Check it before anything is published. I will avoid `.aap/` as a path.

### Security gaps

**E. An artifact acts with the power of whoever opens it.** If sharing were an ordinary call, a malicious artifact could make itself public as soon as its owner opened it. Fix: two separate surfaces. Artifact code gets storage and identity. Sharing, installing, updating code and full export sit on an owner surface that artifact code cannot reach.

**F. A new version of the code can loosen its own access rules.** The rules live in the description file. An update could change "only the owner can read" to "any viewer can read" and expose old records. Neither doc covers this (question 6).

**G. "The artifact can't fake the author" is true, but narrower than it sounds.** The runtime can prove which signed-in account a record came from. It cannot prove that the person meant to write it, because the code could post without asking. The spec should say this plainly.

**H. Nothing stops an artifact from sending data elsewhere.** Code that can read records and reach the network can leak them. Fix: no outside network access in version one. MCP Apps already [blocks connections by default](https://raw.githubusercontent.com/modelcontextprotocol/ext-apps/main/specification/2026-01-26/apps.mdx). Declared exceptions can come later. Milestone 1 can specify this but not test it.

### Gaps in the model

**I. Two meanings of "edit" are mixed.** Editing a record and editing the artifact's code are different powers. The draft roles (viewer, contributor, author) cover only records. Nothing says who may change the code, and `owner` is missing.

**J. Nobody can moderate.** Only the author can delete a comment, so an owner cannot remove abuse or spam.

**K. The page cannot show who wrote something.** A record holds `user_a`, and no call turns that into a name. The demo page needs one.

**L. An artifact and a running copy of it are the same thing in the draft.** Two teams could install the same `project-updates`. Each needs its own data, members and runtime-issued ID.

**M. Storage behavior is undefined where databases differ.** Examples are sort order for text, missing values, large numbers, and paging while records change. The same page would behave differently on SQLite and MongoDB. The spec must define each one.

**N. Changing a collection's fields is not covered.** If ChatGPT adds a required field, are the old records invalid? The storage proposal refuses any code change that would make stored records invalid.

**O. Some failure cases are undefined.** Should a delete based on an old version be rejected? I propose yes. What does a rejected update return to someone who may not read the record? I propose that permission is checked first, so nothing leaks.

### Weak ideas

**P. The final demo does not prove what it says about moving.** ChatGPT can add a feature on the same runtime, where users and data never move. That proves shared building, which is the main problem. It does not answer the user ID question.

**Q. Sign-in will not solve user IDs when moving.** OpenID Connect allows a provider to give each app a different ID for the same person, and says email must not be treated as unique ([spec](https://openid.net/specs/openid-connect-core-1_0.html)). See section 5 for how milestone 1 avoids making this worse.

**R. "From a slide deck to a multiplayer game" promises too much for version one.** The storage model suits turn-based games and shared lists. It does not suit real-time play. Shared scores also have a limit: the runtime can prove who sent a score, not that it was earned.

**S. `needs` repeats what the file already says.** An artifact with collections obviously needs storage, so the two can disagree. `storage.watch` is also "needed" by the artifact but optional for runtimes, and nothing says what happens when it is missing.

**T. The draft does not follow the reuse proposal.** It uses `title`, while the [web app manifest](https://www.w3.org/TR/appmanifest/) uses `name`. `madeBy` is an unsigned claim, not proof, and full C2PA signing is too heavy for version one.

**U. MCP is closer than the handoff suggests.** The [MCP Apps working group](https://modelcontextprotocol.io/community/working-groups/apps.md) has how apps are "persisted" in its scope, and is working on a security model and conformance tests. The case for AAP rests on identity, shared data and permissions.

**V. The "stop and rethink" test has no measure.** Before the MCP server is built, I suggest asking an AI to port the demo page without the standard and recording what is lost.

## 3. Questions that block milestone 1

Each has a recommended answer. "Yes to all" is enough if you agree.

**1. Storage model: is it approved?**
Open. Deependra asked for a full design first. See the [storage proposal](../proposals/storage-model.md).

**2. Who is version one for?**
Answered on December 24, 2026: everyone, not only companies and developers building their own artifact tools.
I read this as who the standard must work for, not as more features in milestone 1. It changes the plan in these ways:
- The examples cover a static document, a personal tracker, a turn-based game and a poll, as well as the project update page.
- Safe defaults and clear errors become requirements, because many owners will never read the rules.
- One person on one laptop is a valid runtime. It can use a single local account, with no sign-in provider. OpenID Connect applies once other people sign in.
- Later work for AI tools and people who don't code, such as the SDK and MCP server, stays outside milestone 1.

**3. Can people always export their data from a restricted artifact?**
Recommended: yes, with "their data" defined. Anyone signed in can export the records they wrote, even after losing access, for as long as the artifact exists. The owner can export everything: code, all records and access rules. Whether that includes author-only records is decision 2 in the storage proposal. A restriction can block copying the code or exporting other people's records, but not those two rights.
Consequence: this is a "must", so a company that forbids any export could not claim to conform.

**4. Which license?**
Recommended: Apache 2.0 for code and spec. It includes a patent grant, which MIT does not state. It is also what [MCP uses](https://modelcontextprotocol.io/community/governance.md) for new code and specs. This is not legal advice.

**5. What is the interface underneath the TypeScript types?**
Recommended: JSON-RPC 2.0 messages, with TypeScript types on top. MCP and MCP Apps use the same format, so showing an artifact inside MCP Apps stays possible. The tests talk to any runtime through those messages.

**6. Who can do what?**
Recommended: three roles that build on each other, plus one rule.
- Viewer: read.
- Contributor: also create records.
- Owner: also share, change the code, and delete any record. One owner per artifact in version one.
- Author: not a role. It is a rule meaning "the person who created this record".

A code update that loosens access is refused until the owner explicitly approves that change.

**7. Can people without an account use an artifact, and what does it learn about those who sign in?**
Recommended: without an account, people can read an artifact only if its owner made it public, and cannot write. For signed-in people, the artifact gets an ID and a display name, but no email address.

**8. Can the milestone 1 runtime run without showing artifacts?**
Recommended: yes. It would store artifacts, check sign-in tokens, enforce permissions and answer calls, with no screen. Isolation and network blocking would be in the spec, marked "not testable yet" with the reason. They become testable when the demo page is built.

### Other "Proposed" items

| Item | Effect on milestone 1 | Recommended |
| --- | --- | --- |
| Two halves, conformance tests, reference runtime | Your brief already asks for them | Treat as approved |
| Web app manifest names | Field names in the description file | Yes, where the meaning matches |
| C2PA | Recording which AI made it | Later. Keep a simple `madeBy` claim |
| Restricted artifacts say so and stay readable | One field in the description file | Yes |
| Work inside MCP Apps | Only through question 5 | Keep possible, don't build |
| Governance trigger | None | No answer needed now |

## 4. Improved JSON drafts

These assume the recommended answers. They are not final.

```json
{
  "aap": "0.1",
  "id": "project-updates",
  "name": "Project updates",
  "description": "A page where a team posts project updates and discusses them.",
  "version": "0.1.0",
  "madeBy": [{ "type": "agent", "name": "Claude" }],
  "entry": "index.html",
  "collections": {
    "updates": {
      "schema": {
        "type": "object",
        "properties": {
          "text": { "type": "string", "maxLength": 5000 },
          "status": { "type": "string", "enum": ["on-track", "at-risk", "off-track"] }
        },
        "required": ["text"]
      },
      "access": {
        "read": ["viewer"],
        "create": ["contributor"],
        "update": ["author"],
        "delete": ["author", "owner"]
      }
    },
    "comments": {
      "schema": {
        "type": "object",
        "properties": {
          "updateId": { "type": "string" },
          "text": { "type": "string", "maxLength": 5000 }
        },
        "required": ["updateId", "text"]
      },
      "access": {
        "read": ["viewer"],
        "create": ["contributor"],
        "update": ["author"],
        "delete": ["author", "owner"]
      }
    }
  }
}
```

| Change | Why |
| --- | --- |
| Removed `visibility` | Only the owner can share, through the runtime (A) |
| Removed `needs` | Collections already show that storage is used. An optional `requires` list covers features the artifact cannot run without, such as `storage.watch` (S) |
| `title` became `name` | Matches the web app manifest (T) |
| `fields` became `schema` | JSON Schema already covers types, required fields and limits, so we don't invent a format |
| Access rules grouped under `access` | Keeps rules apart from data structure, and lets each action allow more than one group, such as author and owner for `delete` (J) |
| `madeBy` became a list | The demo has Claude build and ChatGPT add to the same artifact |

A static document needs only `aap`, `id`, `name`, `version` and `entry`.

The stored record keeps its draft shape, with globally unique IDs. The storage proposal defines how it behaves. `author` never changes, and `updatedBy` records who made the last edit.

## 5. Choices that affect moving users later

Moving is not in milestone 1. These choices keep it possible:

- The runtime keeps each person's sign-in provider and provider ID privately, beside the ID that the artifact sees.
- The owner's export lists the people who appear in it, so a later runtime has something to match. This is personal data, so the artifact itself never receives it.
- Record IDs and authors stay unchanged in an export.

One risk remains. Giving no email to the artifact is good for privacy, but matching people later will probably need a step where each person claims their old account. I have not designed that.

## 6. Repo structure

```text
agent-artifact-protocol/
  spec/
    aap.md                  the written spec; every "must" has an ID
    schema/                 JSON Schema for the description, record and export
    examples/valid/
    examples/invalid/       each with the reason it must fail
  packages/
    interface/              TypeScript types for the messages
    conformance/            the tests, and a command to run them on any runtime
    runtime-sqlite/         the reference runtime
  scripts/                  check that every "must" has a test or a reason
  docs/
    overview.md
    decisions/              one file per design decision
    plans/  proposals/
    later.md
  LICENSE
```

**Language:** TypeScript. I found no strong case against it. Artifacts are mostly web pages, and the interface types can be reused in the later SDK.

**SQLite:** Node's built-in SQLite, which needs no extra package. It is still marked a [release candidate](https://nodejs.org/download/release/v26.12.1/docs/api/sqlite.html), not stable, so it would sit behind one file that is easy to swap.

## 7. Plan for milestone 1

Each step ends with passing tests and a local commit.

1. **Set up.** Repo tooling, license, `later.md`, and decision records for your answers.
2. **Description file.** Spec text, JSON Schema, valid and invalid examples, and a test that checks every example.
3. **Interface.** Storage follows the approved proposal. Spec text and types for storage, identity, permissions, export and errors, split into the artifact surface and the owner surface.
4. **Conformance tests.** Written from the spec before the runtime exists, and run through JSON-RPC messages. Tests act as several people, including one with no access.
5. **SQLite runtime.** Built one part at a time: records and versions, then permissions, sign-in tokens, sharing and export.
6. **Test the tests.** Break the runtime on purpose, for example by accepting an old version or trusting a supplied author, and confirm that the tests fail each time.
7. **Close out.** Check that every "must" is covered, then list what is untested or uncertain.

**Done means:** the SQLite runtime passes every required test, each deliberate break is caught, and every "must" has a test or a written reason.

**What it will not prove:** isolation in a real browser, a live sign-in provider (tests would use a local stand-in that issues real signed tokens), a second database, or a runtime written by someone else. The last is the strongest test of a standard.

**Going to `later.md`:** moving users, changing several records as one step, network exceptions, outside services that need keys, file uploads, real-time play, more than one owner, ownership transfer, record history, and signed provenance.
