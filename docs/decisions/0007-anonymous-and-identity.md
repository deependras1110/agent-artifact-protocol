# 7. What people without accounts can do, and what artifacts learn

Status: Approved by Deependra on December 24, 2026.

## Question

Can people without an account use an artifact, and what does it learn about signed-in people?

## Options

- Require an account always
- Allow anonymous reading and writing
- Allow anonymous reading of public artifacts only

## Decision and reason

Anonymous people can read public artifacts and nothing else. Artifacts get a user ID and display name, never an email address or provider ID.

## Consequences

- A signed-in stranger on a public artifact has the viewer role. They can create records only where the description lets viewers do so, such as in a public poll.
- If a provider sends no name, the runtime must not show the email address in its place.
