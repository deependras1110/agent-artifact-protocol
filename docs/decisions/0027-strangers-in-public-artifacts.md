# 27. What strangers can do in a public artifact

## Question

The description of an artifact says what viewers may do, and an AI often writes it. If the owner makes the artifact public, does that also hold for everyone who signs in?

## Options

- Yes: the description decides
- Yes, but a tool must warn the owner first
- The owner decides, and strangers can only read unless the owner allows more

## Decision and reason

The owner decides. `sharing/setPublic` has a second switch, `publicWrite`, which is off unless the owner turns it on. The owner is responsible for the artifact, and may not know what its description says. With it on, strangers get what the description gives viewers, and no more.

`identity/me` returns `readOnly`, so that a page can hide what would not work. The role alone does not say it: an invited viewer and a stranger are both viewers.

## Consequences

- A public poll needs one more choice from its owner.
- With the switch off, strangers cannot change or delete what they wrote while it was on. They can still export it.
- With the switch on, a new version of the code can add a new collection that strangers may write in, without approval. [Decision 11](0011-approving-looser-access.md) treats a new collection the same way for everyone.
