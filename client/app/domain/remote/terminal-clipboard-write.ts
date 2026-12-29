// A clipboard write opened inside a press and filled once the copied text is known. A browser refuses a write
// started some seconds after the press, which a long drag or a round trip to tmux outlasts.

const TEXT_TYPE = "text/plain";

interface OpenWrite {
  resolve: (content: Blob) => void;
  reject: () => void;
  written: Promise<boolean>;
}

export interface PressWrite {
  open(): void;
  // Answers whether the text reached the clipboard, or null where no write is open.
  fill(text: string): Promise<boolean> | null;
  drop(): void;
}

export function createPressWrite(): PressWrite {
  let current: OpenWrite | null = null;

  function drop(): void {
    current?.reject();
    current = null;
  }

  function open(): void {
    drop();

    // An insecure page has no clipboard object, and an older browser no ClipboardItem.
    if (typeof ClipboardItem === "undefined" || typeof navigator.clipboard?.write !== "function") return;

    let resolve!: OpenWrite["resolve"];
    let reject!: OpenWrite["reject"];
    const content = new Promise<Blob>((res, rej) => {
      resolve = res;
      reject = rej;
    });

    // A write refused at once never reads its content, whose rejection would go unhandled.
    content.catch(() => {});

    try {
      const written = navigator.clipboard.write([new ClipboardItem({ [TEXT_TYPE]: content })]).then(
        () => true,
        () => false
      );

      current = { resolve, reject, written };
    } catch {
      // A browser that takes no pending content: the text is written once it is known.
    }
  }

  function fill(text: string): Promise<boolean> | null {
    const write = current;

    if (write === null) return null;

    current = null;
    write.resolve(new Blob([text], { type: TEXT_TYPE }));

    return write.written;
  }

  return { open, fill, drop };
}
