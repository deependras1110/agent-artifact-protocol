# 1. TypeScript, run directly by Node

Status: Approved by Deependra on December 24, 2026. The "no build step" detail was made by Claude.

## Question

Which language should the interface, tests and reference runtime use?

## Options

- TypeScript
- A compiled language such as Go or Rust
- Python

## Decision and reason

TypeScript. Artifacts are mostly web pages, so the types can be reused in a later SDK. Node 22.18 and later runs TypeScript files directly, so the repo has no build step.

## Consequences

- The code uses only TypeScript syntax that Node can strip.
- Publishing packages later will need a build step.
