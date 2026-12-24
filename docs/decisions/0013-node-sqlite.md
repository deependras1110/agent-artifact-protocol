# 13. Node's built-in SQLite

Status: Approved by Deependra on December 24, 2026.

## Question

Which SQLite library should the reference runtime use?

## Options

- `node:sqlite`: no extra package, but a release candidate rather than stable
- `better-sqlite3`: mature, but needs a native binary

## Decision and reason

`node:sqlite`, used from one file so that it is easy to replace.

## Consequences

- Node 22 prints an experimental warning, which the scripts turn off.
