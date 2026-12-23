// Lets pending promises settle: resolves on the next turn of Node's event loop.

const turn = async (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

export { turn };
