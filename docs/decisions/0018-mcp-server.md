# 18. What the MCP server can do, and where it runs

Status: Made by Claude while building the MCP server. Not reviewed by Deependra yet.

## Question

How does an AI make artifacts for someone who does not write code, and how much may it do for them?

## Options for where it runs

- A program on the person's computer, which the AI app starts
- A web address that AI apps connect to, with OAuth sign-in

## Options for what it can do

- Every call on the owner surface
- Only making, reading and changing the code of artifacts

## Decision and reason

A program on the person's computer. It needs no hosting and no second sign-in system, and most AI apps on a computer can start one. It also starts the host, so that the AI can give the person a link that works at once. The tools do not depend on how they are reached, so a web address can be added later.

Only the code of artifacts. An AI reads text that other people wrote, and that text can trick it. So it cannot share, publish or delete an artifact, and it does not see stored records. The person has buttons for all of this.

The guide is a tool, because many AI apps do not show MCP resources to the AI. It is put together from the SDK's README, the schema and the starter, so it cannot fall behind them.

## Consequences

- A person cannot ask the AI to add a record or summarize what is stored.
- ChatGPT and Claude in a browser cannot use it without a tunnel.
- It uses the official MCP package, which supports the 2025 and 2026-07-28 versions of MCP.
- An artifact's files are read through `export/all`, because no other call returns them. The server drops the records and people from the answer.
