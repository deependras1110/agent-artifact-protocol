# 22. Saving several records together

## Question

A pasted block, a sorted sheet or a moved row changes many records. How can an artifact save them without ending up half saved?

## Options

- Separate calls only
- One call that saves up to 100 changes, all or none

Then, for that call:

- Only creating records, or also updating and deleting them
- The name `storage/batch`, `storage/transaction` or `storage/write`
- An error that names the first failed change, or all of them
- A retry key for each new record, or one for the whole call
- 100 full records, or 1,000,000 bytes together

## Decision and reason

`storage/batch` creates, updates and deletes records in any of the artifact's collections, all or none. The name does not promise more than this, as "transaction" would.

The error names the first change that failed, because one failure can cause the next. One key covers the whole call: with a key for each new record, sending the call again would fail at its updates, although the first one worked. A batch changes each record only once, and holds up to 1,000,000 bytes, so that one call does not hold up others for long.

## Consequences

- A runtime needs a database that can save several records in one step.
- A runtime remembers batches for at least 24 hours.
- More than 100 changes still need several calls, and can stop between them.
