# 4. JSON records in collections

Status: Approved by Deependra on December 24, 2026.

## Question

How do artifacts save and load data?

## Options

- Key and value
- One document per artifact
- SQL per artifact
- Append-only event log
- Automatic merging (CRDTs)
- JSON records in named collections

## Decision and reason

JSON records in collections, with the five guarantees in the [storage proposal](../proposals/storage-model.md). The runtime does only what untrusted code cannot do for itself.

## Consequences

- Fields in use can be retired but not removed.
- Changing several records as one step is left out of version one.
