# 9. The first runtime has no screen

Status: Approved by Deependra on December 24, 2026.

## Question

Must the milestone 1 runtime display artifacts?

## Options

- Yes, in a browser
- No

## Decision and reason

No. It stores artifacts, checks sign-in tokens, enforces permissions and answers messages. Nothing on screen is needed to prove those parts.

## Consequences

- Isolation and network blocking are specified but marked not testable yet.
- They should be tested when the demo page is built.
