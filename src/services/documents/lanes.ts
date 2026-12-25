class DocumentLanes {
  private readonly lanes = new Map<string, Promise<void>>();

  // oxlint-disable-next-line typescript/promise-function-async -- returns the lane promise itself, as LspBridge.inLane does, so lane timing stays as it was
  public run<Result>(docId: string, task: () => Promise<Result>): Promise<Result> {
    const previous = this.lanes.get(docId) ?? Promise.resolve();
    const run = previous.then(task);
    const settled = run.then(
      () => {},
      () => {}
    );
    this.lanes.set(docId, settled);
    void settled.then(() => {
      if (this.lanes.get(docId) === settled) {
        this.lanes.delete(docId);
      }
    });
    return run;
  }
}

export { DocumentLanes };
