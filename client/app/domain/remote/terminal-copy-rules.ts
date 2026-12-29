// What the terminal's copy and paste settings make of a text (docs/remote.md, 「The terminal interface」).

// How long after the left button is let go an OSC 52 is still the drag's own.
export const SELECTION_REPLY_MS = 3_000;

/**
 * Whether an OSC 52 body is tmux handing over what the pointer selected, rather than a program copying: it names
 * no selection, and arrives while the left button is held or shortly after it was let go.
 */
export function isTerminalSelection(body: string, held: boolean, sinceReleaseMs: number): boolean {
  return body.startsWith(";") && (held || sinceReleaseMs <= SELECTION_REPLY_MS);
}

export function stripTrailingSpaces(text: string): string {
  return text.replace(/[ \t]+(?=\r?$)/gm, "");
}

// C0 but tab and the line breaks, DEL, and C1: what can make a shell act on a paste before it is read.
const CONTROL_CHARACTERS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/;

export function holdsControlCharacters(text: string): boolean {
  return CONTROL_CHARACTERS.test(text);
}
