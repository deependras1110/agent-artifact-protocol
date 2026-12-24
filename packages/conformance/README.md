# Conformance tests

These tests check any runtime, in any language, against [the spec](../../spec/aap.md).

```sh
node packages/conformance/src/cli.ts -- <command that starts your runtime's harness>
```

If your runtime shows artifacts, add `--browser /path/to/chrome` before `--`. Without it, the browser tests are skipped. They need Chrome 152 or later.

Add `--only STO-14` before `--` to run the tests for one rule.

## The harness

The harness is a small program that you write around your runtime. It reads one JSON object per line from standard input and writes one per line to standard output. It exists only for testing. Never ship it, because it lets its caller open sessions directly.

| Line from the tests | Answer |
| --- | --- |
| `{"id":1,"harness":"start","params":{"issuers":[{"issuer","audience","jwks"}]}}` | `{"id":1,"result":{}}`. Start empty, and trust these sign-in providers |
| `{"id":2,"harness":"signIn","params":{"token":"..."}}` | `{"id":2,"result":{"session":"..."}}`, a session on the owner surface. For a bad token, `{"id":2,"error":{...}}` |
| `{"id":3,"harness":"open","params":{"session":"..." or null,"artifact":"..."}}` | A session on the artifact surface for that person, or for nobody if `session` is null. If they may not open it, an `error` with the same `data` as the protocol's errors |
| `{"id":4,"harness":"show","params":{"session":"..." or null,"artifact":"..."}}` | `{"id":4,"result":{"url":"..."}}`, an address that shows the artifact to that person in a new browser. Only for the browser tests |
| `{"session":"...","message":{JSON-RPC message}}` | `{"session":"...","message":{JSON-RPC response or notification}}` |

`signIn` receives a finished ID token, signed with a key from `jwks`. The tests make their own keys, so no network is needed. The tests send some lines without waiting for earlier answers.

## What passing does not show

The tests cannot check the rules marked "Not testable" in the spec. The browser tests cannot tell whether three of the ways out are blocked: a name lookup, an early connection and speculation rules. They also do not check a real sign-in flow, speed, or whether data survives a crash.
