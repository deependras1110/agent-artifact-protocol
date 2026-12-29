# Host

Shows artifacts in a browser, on top of the SQLite reference runtime. It exists to prove the spec. Do not use it for real data yet.

## Alone on your own computer

```sh
AAP_LOCAL_NAME="Your name" npm start
```

Open http://localhost:4600, sign in, and choose a folder with an artifact, such as `artifacts/project-updates`.

Signing in asks for no password, because there is only one account. Anyone who uses this computer can sign in as you.

## With other people

Register this host at an OpenID Connect provider, with the redirect address `<your address>/callback`. Then set:

| Setting | Meaning |
| --- | --- |
| `AAP_ISSUER` | The provider's address |
| `AAP_CLIENT_ID`, `AAP_CLIENT_SECRET` | What the provider gave you |
| `AAP_URL` | The address that people use, with `https`. The default is `http://localhost` and the port |
| `AAP_PORT` | The default is 4600 |
| `AAP_DB` | The database file. The default is `aap.db` |

The host listens only on this computer. To let others in, put a web server with HTTPS in front of it, and keep the `Host` header.

To share an artifact, the other person signs in once and gives you the user ID on their home page.

If you make an artifact public, anyone with the link can read it. A second box lets everyone who signs in take part, and shows what they could do before you agree.

## Changes that wait for the owner

An AI can send a new version through the [MCP server](../mcp/README.md). If that version gives more people access to existing records, it waits at `/approve/<artifact>` until the owner approves it. The page of the artifact shows the owner a notice with a link, when it opens and when they come back to it.

## Tests

`npm run test:host` and `npm run test:browser` need Chrome 152 or later. Set `AAP_BROWSER` if it is not at `/usr/bin/google-chrome`.
