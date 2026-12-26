# Agent Artifact Protocol (AAP)

An open standard for how artifacts made by AI are described, run, stored, secured and shared. An artifact is anything made to be opened on the web, such as a document, spreadsheet, game, 3D model or application.

Status: version 0.1, a draft. Nothing is stable yet, and no packages are published.

| Where | What |
| --- | --- |
| [spec/aap.md](spec/aap.md) | The spec |
| [spec/schema](spec/schema), [spec/examples](spec/examples) | JSON Schemas, with valid and invalid examples |
| [packages/interface](packages/interface/src/index.ts) | The messages as TypeScript types |
| [packages/conformance](packages/conformance/README.md) | Tests for any runtime, in any language |
| [packages/runtime-sqlite](packages/runtime-sqlite/src/runtime.ts) | The reference runtime. It has no screen |
| [packages/host](packages/host/README.md) | Shows artifacts in a browser, with sign-in |
| [packages/sdk](packages/sdk/README.md) | The SDK: building blocks for the code of an artifact. **Start here to write one yourself** |
| [packages/mcp](packages/mcp/README.md) | The MCP server: lets an AI make artifacts. **Start here to ask an AI for one** |
| [packages/create](packages/create/template) | The starter template, and commands to copy and check it |
| [artifacts/project-updates](artifacts/project-updates) | An example artifact: a page where a team posts updates and comments |
| [docs](docs) | Overview, decisions, plans and ideas for later |

## Run it

You need Node 22.18 or later.

```sh
npm ci
npm test              # types, spec coverage, examples, runtime, SDK, MCP server and conformance tests
npm run test:mutants  # breaks the runtime on purpose and checks that the tests notice

# These need Chrome 152 or later. Set AAP_BROWSER if it is not at /usr/bin/google-chrome.
npm run test:host     # sign-in, and teams using the project update page and the starter, and approving an AI's change
npm run test:browser  # conformance tests for the host, including isolation

AAP_LOCAL_NAME="Your name" npm start  # try it yourself at http://localhost:4600
```

## Ask an AI for an artifact

Add the [MCP server](packages/mcp/README.md) to Claude, ChatGPT or another AI app on your computer, and ask for what you need.

## Make an artifact yourself

```sh
npm run artifact -- new ../team-list --name "Team list"
```

This copies a small working artifact into a new folder. The [SDK's README](packages/sdk/README.md) explains the rest.

The reference runtime exists to prove the spec. Do not use it for real data yet.

## License

[Apache 2.0](LICENSE)
