# Agent Artifact Protocol (AAP)

An open standard for how artifacts made by AI (documents, games, small apps) are described, run, stored, secured and shared.

Status: version 0.1, a draft. Nothing is stable yet, and no packages are published.

| Where | What |
| --- | --- |
| [spec/aap.md](spec/aap.md) | The spec |
| [spec/schema](spec/schema), [spec/examples](spec/examples) | JSON Schemas, with valid and invalid examples |
| [packages/interface](packages/interface/src/index.ts) | The messages as TypeScript types |
| [packages/conformance](packages/conformance/README.md) | Tests for any runtime, in any language |
| [packages/runtime-sqlite](packages/runtime-sqlite/src/runtime.ts) | The reference runtime. It has no screen |
| [packages/host](packages/host/README.md) | Shows artifacts in a browser, with sign-in |
| [artifacts/project-updates](artifacts/project-updates) | An example artifact: a page where a team posts updates and comments |
| [docs](docs) | Overview, decisions, plans and ideas for later |

## Run it

You need Node 22.18 or later.

```sh
npm ci
npm test              # types, spec coverage, examples, runtime and conformance tests
npm run test:mutants  # breaks the runtime on purpose and checks that the tests notice

# These need Chrome 152 or later. Set AAP_BROWSER if it is not at /usr/bin/google-chrome.
npm run test:host     # sign-in, and a team using the project update page
npm run test:browser  # conformance tests for the host, including isolation

AAP_LOCAL_NAME="Your name" npm start  # try it yourself at http://localhost:4600
```

The reference runtime exists to prove the spec. Do not use it for real data yet.

## License

[Apache 2.0](LICENSE)
