// A point where a test holds something up until it opens the gate.

const DEADLINE_MS = 4000;

interface Gate {
  open: () => void;
  /** Resolves once the gate opens. Rejects at the deadline, so a regression fails its own test instead of hanging the run. */
  opened: () => Promise<void>;
}

function gate(): Gate {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  const opened = async (): Promise<void> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('the gate was never opened'));
      }, DEADLINE_MS);
    });
    try {
      await Promise.race([promise, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  return { open, opened };
}

export { gate };
export type { Gate };
