# 21. What every runtime lets an artifact do in the page

## Question

The protected frame blocks more than the network. What may an artifact count on in every runtime?

## Options

- Leave it to each runtime
- List what every runtime must allow

## Decision and reason

A list (WEB-4): reading its own files and its own `blob:` addresses, WebAssembly, and workers from `blob:` addresses. Common 3D libraries need these. Without them, three.js shows a model without its pictures. None of them reaches the network.

## Consequences

- The attacks in the isolation test also run from inside workers.
- Full screen, locking the mouse pointer and downloads stay unavailable.
