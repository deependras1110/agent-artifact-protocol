# 16. How a page talks to the runtime, and how it is locked in

Status: Made by Claude while building the project update page. Not reviewed by Deependra yet.

## Question

How do messages travel between an HTML artifact and the runtime, and what stops the artifact from sending data elsewhere?

## Options for messages

- A script that every runtime adds to the page
- A message channel that is set up with a handshake
- Plain `window.parent.postMessage` with the JSON-RPC messages

## Options for isolation

- A separate web address for every artifact
- A sandboxed frame without an origin

## Decision and reason

Plain `postMessage`: it needs no setup, any page can do it in a few lines, and MCP Apps sends its messages the same way.

A sandboxed frame without an origin: it works on one address, also on a laptop. Around it are a Content-Security-Policy on the artifact's files, one on the host's page, and Chrome's Connection-Allowlist header.

The last one was added after testing. With the first two alone, Chrome let an artifact out in two ways: through WebRTC, and by going to an outside address. The page did not load, but the browser had already connected, and the address itself can carry data.

## Consequences

- Full protection needs Chrome 152 or a relative. Other browsers get a warning.
- An artifact cannot use any outside service, not even a font. That is deliberate for version one.
- An artifact has no cookies, browser storage, windows or dialogs of its own.
