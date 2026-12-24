# 11. Looser access needs the owner to approve that exact change

Status: Approved by Deependra on December 24, 2026. The message shape was made by Claude.

## Question

A new code version can loosen its own rules. How does the owner approve that?

## Options

- Refuse loosening completely
- A yes or no flag
- The runtime lists the changes, and the owner sends the same list back

## Decision and reason

The runtime refuses with a list of what gets looser. The owner repeats the call with that list. A flag could be sent by a tool that never read the changes.

## Consequences

- Tools must show the list to a person. The runtime cannot check that they did.
- A new collection is not loosening, because it has no old records.
