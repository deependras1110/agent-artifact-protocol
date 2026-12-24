# Artifact deletion and the project update page: result

December 24, 2026. This covers the step after [milestone 1](milestone-1-result.md).

## What was built

- Owners can delete an artifact for good (CHG-7, CHG-8, [decision 15](../decisions/0015-deleting-an-artifact.md)).
- Rules for artifacts in a browser (sections 9 and 10 of the [spec](../../spec/aap.md), [decision 16](../decisions/0016-artifacts-in-a-browser.md)).
- A small [host](../../packages/host/README.md) that shows artifacts, with OpenID Connect sign-in, sharing, updating, export and deletion.
- The [project update page](../../artifacts/project-updates), which uses only the standard calls.

## What was checked

| Check | Result |
| --- | --- |
| Conformance tests on the host, in Chrome 159 | 103 passed, 1 skipped because it needs a runtime without `watch` |
| An owner, two contributors and a viewer use the page together, each signed in through a test provider | Passed |
| Sign-in and the host's own defenses | 5 tests passed |
| Deliberate breaks | 89 of 89 caught |

The team test covers live updates, names, editing the same text in two tabs, an update of the page's code with stored records, a full export, and deletion while others have the page open.

## What testing found

- **Usual browser protection was not enough.** A sandboxed frame with a Content-Security-Policy let artifact code out through WebRTC. It also let Chrome connect to an outside address before refusing to go there. Chrome's Connection-Allowlist header stopped both.
- **The sign-out button did not work**, because a privacy header hid where the request came from. Fixed.

## Not proven

- **Other browsers.** Only Chrome was tested. Firefox and Safari do not have the header, so an artifact there can probably still send data out. The host shows a warning.
- **Three ways out** that the test server cannot see even without protection: a name lookup, an early connection and speculation rules. The header is meant to block them.
- **A real sign-in provider** such as Google or Microsoft. The test provider is real OpenID Connect software, but runs locally.
- **Real people.** The team was four automated browsers.
- **ChatGPT adding a feature**, the last part of the proof in the overview. The update in the test was written by hand.
- **Phones, screen readers and speed.**

## Gaps

- An owner can only share with someone who has signed in once and sent their user ID.
- Live updates use one connection per open page. A browser allows about six to one address without HTTPS and HTTP/2, so a seventh open tab would hang.
- Live updates work within one running host only.
- Sign-ins are kept in memory, so a restart signs everyone out.
