# 5. JSON-RPC 2.0 messages under the types

Status: Approved by Deependra on December 24, 2026.

## Question

How can a runtime in any language implement the interface and be tested?

## Options

- TypeScript interface only: other languages cannot implement it
- HTTP and REST: poor fit for a page inside a frame
- JSON-RPC 2.0: used by MCP and MCP Apps

## Decision and reason

JSON-RPC 2.0 is the contract. The TypeScript types describe the same messages.

## Consequences

- The messages do not depend on how they are carried.
- Displaying inside MCP Apps stays possible.
