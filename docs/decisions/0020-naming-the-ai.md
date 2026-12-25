# 20. The MCP server adds the AI to `madeBy`

Status: Made by Claude after the first test with real AIs. Not reviewed by Deependra yet.

## Question

ChatGPT changed an app that Claude made, but did not add itself to `madeBy`. The guide asked for it, and nothing enforced it. How does every AI get onto the list?

## Options

- Ask more clearly in the guide
- Refuse a change if the AI is not on the list
- Take the name of the app that connects, which MCP provides
- Make the AI send its name with each change, and add it to the list

## Decision and reason

The AI must send its name as `made_by`, and the server adds it. An AI can overlook a guide, but not a required field. Refusing would cost an extra round for the same result. The app's name is not always the AI's name, so the list could show both "Claude" and "claude-code" for one maker.

## Consequences

- The name is still a claim, as the spec says. An AI can send a wrong one.
- Names that differ only in capitals count as the same.
- An AI can still remove another name, because the owner may want that.
- A list with 20 names is full, and then no name is added.
- This is a rule of the MCP server, not of the runtime. A change from a folder does not get a name.
