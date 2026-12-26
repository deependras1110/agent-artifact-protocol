# MCP server

Lets an AI make artifacts and change them, for people who do not write code. Ask for "a list where my team tracks who brings what", and get a link to a working artifact with sign-in, shared storage and permissions.

It runs on your own computer, for one person. It exists to prove the spec. Do not use it for real data yet.

## Set up

You need Node 22.18 or later and a copy of this repo, because no packages are published yet. Run `npm ci` in it once. Then add the server to your AI app, with the full path to your copy.

**Claude Code**

```sh
claude mcp add aap --scope user --env AAP_LOCAL_NAME="Your name" -- node --disable-warning=ExperimentalWarning /full/path/packages/mcp/src/main.ts
```

**ChatGPT desktop app and Codex**, which [share their settings](https://learn.chatgpt.com/docs/extend/mcp.md?surface=cli)

```sh
codex mcp add aap --env AAP_LOCAL_NAME="Your name" -- node --disable-warning=ExperimentalWarning /full/path/packages/mcp/src/main.ts
```

**Claude Desktop, and other apps with a JSON settings file**

```json
{
  "mcpServers": {
    "aap": {
      "command": "node",
      "args": ["--disable-warning=ExperimentalWarning", "/full/path/packages/mcp/src/main.ts"],
      "env": { "AAP_LOCAL_NAME": "Your name" }
    }
  }
}
```

ChatGPT in a browser cannot start programs on your computer. OpenAI's [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels.md) is meant to connect it to a local server such as this one. Not tested.

| Setting | Meaning |
| --- | --- |
| `AAP_LOCAL_NAME` | The name that artifacts show for you. The default is your user name on this computer |
| `AAP_DB` | The database file. The default is `.aap/aap.db` in your home folder |
| `AAP_FILES` | A folder from which the AI may take files, with its full path. Without it, the AI can send only text |
| `AAP_PORT` | Where you open artifacts. The default is 4600 |

An AI cannot send a 3D model or a picture as text. To let it use one, set `AAP_FILES` to a folder, put the file in it, and tell the AI its name. The AI can use every file in that folder, except hidden files and links that lead outside, so keep only what you want to share there. A file can be up to 25,000,000 bytes.

All AI apps that use the same database file see the same artifacts, so one can change what another made.

The links work while an AI app with this server is running. To open your artifacts without one, run `AAP_DB=~/.aap/aap.db AAP_LOCAL_NAME="Your name" npm start` in this repo.

## What the AI can do

| Tool | What it does |
| --- | --- |
| `read_guide` | Returns the rules, the format of `aap.json`, how to use the SDK, and the starter artifact |
| `create_artifact` | Installs a new artifact, private to you |
| `list_artifacts` | Lists the artifacts that you own |
| `get_artifact` | Returns an artifact's files |
| `update_artifact` | Changes files. Stored records stay as they are |

It has no tool to share, publish or delete an artifact, or to read what people stored in one. You do that on the artifact's page. If a new version would give more people access to existing records, nothing changes until you approve it in your browser. The AI gives you a link to that page, and the artifact's own page shows a notice too.

Your AI app may have its own safety checks, and may refuse a change before it reaches this server. If you see a refusal but no change is waiting for you, it came from the app.

This limits the tools, not the AI app. An AI that can also run commands on your computer or use your browser could get around it.

## Known limits

- Tried with real AIs once, by one person on macOS, on December 25, 2026. Claude Code made an artifact, and the ChatGPT desktop app added a feature to it. All records, authors and permissions stayed. A change with looser access waited for approval. What changed after that test has not been tried with a real AI.
- Not tested: Codex, Claude Desktop, Windows, and whether several people keep their access when an AI changes an artifact.
- The automated tests use a real MCP client on Linux, but fixed inputs.
- Each AI gives its own name for `madeBy`, and nothing checks that it is true.
- An update replaces the old files for good. There is no undo.
- Nothing runs the code before you open it, so mistakes in it show up only in your browser.
- Other people cannot open the links. For that, run the [host](../host/README.md) with a sign-in provider, and install the artifact there.

## Tests

`npm run test:mcp`, and `npm run test:host` for the parts that need Chrome.
