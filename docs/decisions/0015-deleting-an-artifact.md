# 15. The owner can delete an artifact for good

Status: Deependra approved adding deletion on December 24, 2026. The details below were made by Claude and are not reviewed yet.

## Question

How does an owner delete an artifact, and what happens to what other people wrote in it?

## Options

- Delete at once, for good
- Hide it first, and delete it after some days
- Refuse while it holds other people's records

## Decision and reason

Delete at once, for good. The call names the revision that the owner saw, like an update, so nobody deletes a version they have not seen. A waiting period needs rules for time limits and for restoring, which version one can do without. A runtime can still ask "are you sure?" on screen. Refusing would let any contributor stop the owner from deleting.

## Consequences

- Contributors lose the records they wrote, and can no longer export them. The spec says a tool should warn the owner and offer an export first.
- Accounts stay, because one person can use many artifacts.
- The spec cannot promise anything about backups.
