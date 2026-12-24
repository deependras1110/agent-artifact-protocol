# 14. Unknown fields in the description are refused

Status: Made by Claude while building milestone 1. Not reviewed by Deependra yet.

## Question

What happens when a description has a field the spec does not define?

## Options

- Ignore it: friendlier to future versions, but hides mistakes
- Refuse it
- Refuse it, except names that start with `x-`

## Decision and reason

Refuse it, except for `x-` names, as OpenAPI does. An AI that writes `visibility: "private"` should learn that it has no effect, not believe that it worked.

## Consequences

- A new field in a later spec needs a new `aap` version.
