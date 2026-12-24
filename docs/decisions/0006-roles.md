# 6. Viewer, contributor and owner, plus author

Status: Approved by Deependra on December 24, 2026. How the owner deletes any record was settled by Claude.

## Question

Who can do what?

## Options

- Only viewer and contributor, as in the draft
- Free-form roles defined by each artifact
- Three fixed roles, plus "author" as a relation

## Decision and reason

Three fixed roles that build on each other. "Author" means the person who created a record. The approved answers held two rules that pull against each other: the owner can delete any record, and an author-only record is hidden from the owner inside the artifact. So the owner deletes any record through the owner surface (`records/delete`), and artifact code follows the description.

## Consequences

- Artifact code opened by the owner cannot delete other people's records unless the description allows it.
- One owner per artifact. Transfer is left for later.
