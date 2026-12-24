# Agent Artifact Protocol: an open standard for AI-made artifacts

Dec 22, 2026 · @Deependra Singh Thakur

## Why this matters

Artifacts made by AI agents will be the small software of the future: small applications that help a person or a group manage many parts of life and work.

- **Personal software:** tracking nutrition, health or performance
- **Games:** browser games to play with friends
- **Internal tools:** small apps a business uses to track its work, people and information

This is already starting inside companies. Teams use artifacts for more than static pages: they run small initiatives in them, store project updates and discuss the work in comments.

These will be full applications, with authentication, authorization and a persistent database. Agents such as Claude, ChatGPT, Gemini and Grok will build them.

For this to scale, there has to be a shared standard for how artifacts are built, used and shared across the internet. The standard needs no intelligence of its own. That comes from the agents, and the standard gives them a common way to build.

## The problem

There is no standard way to build the documents, games and small apps that AI tools now produce. ChatGPT builds them one way and Claude another. A company that wants to build its own has no shared rules to follow.

Web APIs don’t have this problem. REST gives them common conventions, so developers know what to expect whoever built the API. Artifacts need the same shared answers to four questions:

- **Security:** how does an artifact run safely and keep secrets out of its code?
- **Storage:** how does it connect to a database?
- **Authentication:** how does it connect to a sign-in system?
- **Interoperability:** how does it work across different AI tools and hosts?

Sharing and moving artifacts are hard as a result. An app made in one place can’t move to another with its users and data intact.

[ChatGPT Sites](https://display.dev/blog/what-is-chatgpt-sites) requires a ChatGPT account for every non-public viewer. MCP standardized how AI connects to tools, and [Agent Skills](https://agentskills.io/home) standardized how agents gain know-how. This standard would do the same for the things AI makes.

## Three roles

The spec defines how each role behaves, and SDKs make each one easy to build.

| Role | What it is | What the standard asks of it |
| --- | --- | --- |
| Builder | The AI, person or tool that makes the artifact | Write a valid description and use only the standard calls |
| Artifact | The thing made: a document, game or app | Say what it is and what it needs; never hold database keys |
| Runtime | Whatever opens and runs it, from a laptop to a hosted service | Provide sign-in, storage and permission checks |

## Scope

One spec covers every artifact, from a slide deck to a multiplayer game. Each artifact uses only the parts it needs.

**In scope**

- **Description:** what it is, who and which AI made it, its version and what it needs
- **Security:** how artifacts are isolated, and how secrets stay out of their code
- **Identity:** how an artifact asks who is using it
- **Storage:** how it saves and loads data, whichever database the runtime uses, with an author and time on each shared entry
- **Permissions:** who can view, edit and share; every artifact is private until its owner shares it
- **Portability:** how code, data and access rules move together

**Out of scope**

- A hosting platform, marketplace or any commercial product
- A new login system or database; the standard reuses what exists, such as OpenID Connect
- New file formats for documents, slides or 3D models
- Any AI model or intelligence of its own

## First slice

The first version covers the description, storage, identity and basic permissions, with working code beside the spec.

1. Draft the spec for those four parts.
2. Build a small open-source runtime as a reference implementation. It exists to prove the spec, not to be sold.
3. Build an SDK and an MCP server so different AIs can make artifacts that follow it.

**Proof it works:** Claude builds a project update page. Two teammates sign in and post updates and comments. ChatGPT then adds a feature, and no users, data or permissions are lost.

## Decisions so far

- **Name:** Agent Artifact Protocol. Two small projects already use similar names: [Pavel Luzanov’s Agent Artifact Protocol](https://github.com/gitpash/agent-artifact-protocol) and [LimeCloud’s Agent Artifact draft standard](https://github.com/limecloud/agentartifact).
- **Adoption:** the standard gives everyone a common way to build artifacts. It does not replace or shut down any company’s artifacts, and a builder can restrict who opens or edits one.
- **Independence:** the standard stands alone. It is not an extension of [MCP Apps](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/) or part of [Open Artifacts](https://github.com/openartifactsai/open-artifacts), an existing open-source tool that makes and hosts artifacts.

## Proposed storage model

An artifact saves JSON records in named collections, such as `updates` and `comments`. It never sees the database. The runtime can keep the records in Postgres, SQLite, MongoDB or plain files.

| Call | What it does |
| --- | --- |
| `get` | Read one record |
| `list` | Read many, with simple filters, sorting and paging |
| `create` | Add a record |
| `update` | Change a record, if it hasn’t changed since it was read |
| `delete` | Remove a record |
| `watch` | Get told when records change (optional for runtimes) |

- **Record details:** the runtime adds an ID, version number, author and time to every record. The artifact can’t fake them.
- **Conflicts:** an update names the version it started from. If someone else changed the record first, the runtime rejects the update and returns the latest version.
- **Structure:** the description file lists each collection, its fields and who can read or write it.
- **Moving:** every runtime can export all collections as JSON.
- **Left out of version one:** SQL, joins and transactions across records.

## Open questions

- **Storage model:** does the proposal above hold up in the project update page test?
- **User IDs:** when an artifact moves, how does the new runtime know which of its users is which?
- **Governance:** when should it move to a neutral foundation?

Decisions, research and build order: Development handoff
