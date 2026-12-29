// How the owner has the terminal copy, paste and take the mouse's buttons (docs/remote.md, 「The terminal
// interface」). Kept in the browser, as the terminal's other choices are.
import { readonly, ref } from "vue";

export const RIGHT_CLICK_ACTIONS = ["none", "paste", "extend"] as const;
export type RightClickAction = (typeof RIGHT_CLICK_ACTIONS)[number];
export const MIDDLE_CLICK_ACTIONS = ["none", "paste"] as const;
export type MiddleClickAction = (typeof MIDDLE_CLICK_ACTIONS)[number];

export interface TerminalSettings {
  rightClick: RightClickAction;
  middleClick: MiddleClickAction;
  copyOnSelect: boolean;
  confirmPaste: boolean;
  stripTrailingSpaces: boolean;
}

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  rightClick: "none",
  middleClick: "paste",
  copyOnSelect: true,
  confirmPaste: false,
  stripTrailingSpaces: false
};

const SETTINGS_KEY = "bmo:remote-terminal-settings";

export function tidyTerminalSettings(value: unknown): TerminalSettings {
  const { rightClick, middleClick, copyOnSelect, confirmPaste, stripTrailingSpaces } = (value ?? {}) as Record<string, unknown>;
  const flag = (stored: unknown, fallback: boolean) => (typeof stored === "boolean" ? stored : fallback);

  return {
    rightClick: (RIGHT_CLICK_ACTIONS as readonly unknown[]).includes(rightClick)
      ? (rightClick as RightClickAction)
      : DEFAULT_TERMINAL_SETTINGS.rightClick,
    middleClick: (MIDDLE_CLICK_ACTIONS as readonly unknown[]).includes(middleClick)
      ? (middleClick as MiddleClickAction)
      : DEFAULT_TERMINAL_SETTINGS.middleClick,
    copyOnSelect: flag(copyOnSelect, DEFAULT_TERMINAL_SETTINGS.copyOnSelect),
    confirmPaste: flag(confirmPaste, DEFAULT_TERMINAL_SETTINGS.confirmPaste),
    stripTrailingSpaces: flag(stripTrailingSpaces, DEFAULT_TERMINAL_SETTINGS.stripTrailingSpaces)
  };
}

function readTerminalSettings(): TerminalSettings {
  try {
    const stored = localStorage.getItem(SETTINGS_KEY);

    return tidyTerminalSettings(stored ? JSON.parse(stored) : null);
  } catch {
    return { ...DEFAULT_TERMINAL_SETTINGS };
  }
}

const settings = ref<TerminalSettings>({ ...DEFAULT_TERMINAL_SETTINGS });
let settingsRead = false;

/** The settings in force, read from the browser the first time they are asked for. */
export function terminalSettings(): TerminalSettings {
  if (!settingsRead) {
    settingsRead = true;
    settings.value = readTerminalSettings();
  }

  return settings.value;
}

export function useTerminalSettings() {
  terminalSettings();

  function change(patch: Partial<TerminalSettings>): void {
    settings.value = { ...settings.value, ...patch };

    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings.value));
    } catch {
      // A private window or blocked site data: the choice holds for this visit only.
    }
  }

  return { current: readonly(settings), change };
}
