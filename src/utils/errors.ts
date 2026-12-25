// An error's message, or the text of anything else thrown or reported as one.
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export { messageOf };
