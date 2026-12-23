// A stand-in for the page that editor/src/platform/monaco/notes.ts writes to, for tests that run under Node.

/** Runs `body` with just enough of a DOM for notes.ts, and returns the notes' text it left on the page. */
async function withNotes(body: () => Promise<void>): Promise<string[]> {
  const shown: { removed: boolean; span: true; textContent: string }[] = [];
  const element = (): any => {
    const node: any = {
      append: (...children: any[]) => {
        for (const child of children) if (child.span === true) shown.push(child);
      },
      addEventListener: () => {},
      setAttribute: () => {},
      remove: () => {
        for (const child of shown) child.removed = true;
      },
    };
    return node;
  };
  let container: any = null;
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      body: { append: (node: any) => (container = node) },
      createElement: (tag: string) =>
        tag === 'span' ? { removed: false, span: true, textContent: '' } : element(),
      querySelector: () => container,
    },
  });
  try {
    await body();
  } finally {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  return shown
    .filter((note) => !note.removed && note.textContent !== '')
    .map((note) => note.textContent);
}

export { withNotes };
