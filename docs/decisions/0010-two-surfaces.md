# 10. Artifact code and the owner use separate surfaces

Status: Approved by Deependra on December 24, 2026.

## Question

An artifact acts with the power of whoever opens it. How do we stop it from sharing itself?

## Options

- One set of calls with permission checks
- Ask for confirmation on each risky call
- Two surfaces, with risky calls missing from the artifact one

## Decision and reason

Two surfaces. Sharing, installing, updating code, moderation and export do not exist on the artifact surface. For the same reason, `visibility` was removed from the description file.

## Consequences

- A host needs its own interface for sharing.
- Confirmation prompts are not relied on for safety.
