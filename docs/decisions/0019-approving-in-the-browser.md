# 19. The owner approves looser access in the browser, not through the AI

Status: Made by Claude while building the MCP server. Not reviewed by Deependra yet.

## Question

[Decision 11](0011-approving-looser-access.md) says that the owner approves looser access. When an AI sends the update, how does the approval reach the runtime?

## Options

- The AI asks in the chat, and sends `approve` itself
- The AI app shows a form, with MCP's elicitation
- The host shows a page where the owner approves

## Decision and reason

A page in the host. An AI that was tricked or is wrong could send `approve` without asking, and the runtime could not tell. Not every AI app can show forms.

The runtime keeps the refused update. The page lists what gets looser, and only a signed-in owner can approve it there.

## Consequences

- Only the newest waiting update is kept. Approving an older one that is still on screen changes nothing.
- An approved update goes through all the usual checks again.
- This is a feature of the reference runtime. The spec does not mention it, and still allows a tool to send `approve` after showing the list.
- An AI that can use the person's browser or run commands could still approve by itself.
