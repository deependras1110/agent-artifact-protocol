# 12. Runtimes are tested through a small command

Status: Made by Claude while building milestone 1. Not reviewed by Deependra yet.

## Question

How does one test suite drive any runtime, act as several people and avoid a real sign-in provider?

## Options

- Import the runtime as a library: TypeScript only
- HTTP: forces a network server on every runtime
- A command that reads and writes JSON lines, as MCP does over standard input and output

## Decision and reason

A command that speaks JSON lines. The suite plays the sign-in provider: it makes its own keys and signs real tokens. The harness messages are for tests only and are not part of the protocol.

## Consequences

- Each runtime needs a small adapter.
- A real provider's login flow is not tested.
