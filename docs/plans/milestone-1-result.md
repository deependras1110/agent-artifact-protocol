# Milestone 1: result

Finished on December 24, 2026. The numbers below are from the last run.

## What exists

| Part | Result |
| --- | --- |
| Spec | 75 rules with a MUST. 69 have tests, and 6 are marked not testable with a reason |
| JSON Schemas | Description, record and export, with 6 valid and 20 invalid examples |
| Conformance tests | 95 tests. 94 pass on the SQLite runtime. The other one is for runtimes without `watch`, and passes when `watch` is turned off |
| Runtime's own tests | 7 pass, including a restart and four processes writing to one database |
| Deliberate breaks | 77 of 77 caught. Every testable rule was broken at least once |

## What this does not prove

- **Nobody else has built a runtime from the spec.** One author wrote the spec, the tests and the runtime, so they can share the same misunderstanding. A second runtime by someone else is the strongest test.
- **Isolation and blocked network access are untested** (SEC-1, SEC-2). Until a runtime that displays artifacts enforces them, an artifact could leak what it reads.
- **No real sign-in provider was used.** The tests sign their own tokens. The login flow itself is not built.
- **No page has used the interface.** The project update page is the next test of whether it is pleasant to build with.
- **Speed was not measured.** The largest test holds 10,000 records.
- **The limits are guesses:** 100,000 bytes per record and 10,000 records per collection.
- **The spec's own database claim is only partly tested.** The rules matched on SQLite, PostgreSQL and MongoDB in a throwaway script. The runtime runs only on SQLite.
- **A crash in the middle of a save was not simulated.** The runtime relies on SQLite transactions for this.

## Gaps found while building

1. **An owner can invite only people who have already signed in,** because sharing uses a user ID. Inviting by email needs a design.
2. **An owner cannot delete an artifact.** This was not in the plan. It is in `later.md`, but it matters for privacy and should come soon.
3. **The spec does not say how long a session lasts.** A runtime can keep someone signed in after their token expires. Access that the owner takes away does stop at once.
4. **`watch` in the reference runtime works inside one process only.** A second process using the same database is not told about changes.

## Choices that Deependra has not reviewed

These were needed to finish and are easy to change now:

- The owner deletes other people's records on the owner surface, not through artifact code ([decision 6](../decisions/0006-roles.md)).
- A signed-in stranger is a viewer of a public artifact. They can write only where the description allows viewers to, as in a public poll ([decision 7](../decisions/0007-anonymous-and-identity.md)).
- The owner approves looser access by sending back the exact list of changes ([decision 11](../decisions/0011-approving-looser-access.md)).
- Runtimes are tested through a small command ([decision 12](../decisions/0012-conformance-harness.md)).
- Unknown fields in the description are refused ([decision 14](../decisions/0014-strict-description.md)).

## Choices that affect moving users later

- Record IDs are unique everywhere, and an export keeps IDs, authors and versions.
- A full export lists each person's sign-in provider and ID there. Another runtime may get a different ID for the same person, so this alone may not be enough to match people.
- An export does not keep retry keys. A save that is retried across a move could create a duplicate.
