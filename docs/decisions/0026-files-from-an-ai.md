# 26. How an AI sends a file that is not text

## Question

An AI writes text. How does a 3D model or picture get into an artifact that it makes?

## Options for sending it

- Not through the AI: the person installs a folder
- As encoded text
- The AI names a file in a folder that the person chose

## Options for choosing the folder

- A setting of the MCP server, `AAP_FILES`
- A fixed folder, `~/.aap/files`
- Whatever folder the AI app shares

## Decision and reason

The AI names a file, and the MCP server reads it. Encoded, even a model of 112 KB is about 150,000 characters, which an AI would have to write out.

The folder is a setting, so the person decides once and the AI cannot change it. Without the setting, the AI can send only text. Hidden files and links that lead outside are refused, because hidden files often hold passwords and keys.

## Consequences

- This is part of the MCP server only. The spec does not change.
- The AI cannot list the folder. The person tells it the file's name.
