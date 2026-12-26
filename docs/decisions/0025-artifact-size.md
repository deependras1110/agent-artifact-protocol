# 25. How large an artifact every runtime accepts

## Question

Without a number, one runtime could take 36 MB and another 1 MB, and an artifact could not count on either.

## Options

- Say nothing
- Set a minimum for the whole artifact

## Decision and reason

A minimum of 25,000,000 bytes for all files together (DESC-14). That is enough for a detailed 3D model. A runtime may accept more.

## Consequences

- An update sends all files again, so a small change to a large artifact is slow.
