/** The bridge's own refusal of a Git blame, which may pass on the next try; a Git run that failed is any other error. */
class BlameRefusedError extends Error {
  public constructor(reason: string) {
    super(`Git blame unavailable: ${reason}`);
    this.name = 'BlameRefusedError';
  }
}

export { BlameRefusedError };
