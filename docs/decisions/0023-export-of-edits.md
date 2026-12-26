# 23. Whose export holds an edited record

## Question

Someone edits a record that another person created. Is it in the export of the person who edited it?

## Options

- No, and say so clearly
- Yes, if they were the last to edit it
- Yes, with a history of every edit

## Decision and reason

No. An export holds the records that the person created. Adding the last edit would still miss earlier ones, and a full history is a much larger feature.

## Consequences

- In a shared spreadsheet, what someone typed in a cell can be in another person's export only.
- The owner's export has every record.
