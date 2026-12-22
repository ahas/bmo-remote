import { desktopHostSetting, desktopPortSetting } from "./settings";
import { useStoreSql } from "./store";

// Where the desktop is, as the settings and the store say it.

// The only machine the desktop reaches, and the port its RDP server listens on unless the store
// names another (docs/remote.md, 「Where the desktop is」).
export const DESKTOP_HOST = desktopHostSetting();
export const DEFAULT_DESKTOP_PORT = desktopPortSetting();
export const DESKTOP_PORT_KEY = "desktop_port";

export async function desktopPort(read: () => string | null | Promise<string | null> = readDesktopPortSetting): Promise<number> {
  let stored: string | null;

  try {
    stored = await read();
  } catch (error) {
    throw new Error(`${DESKTOP_PORT_KEY} could not be read from the store: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (stored === null) return DEFAULT_DESKTOP_PORT;

  const value = Number(stored);

  if (stored.trim() === "" || !Number.isInteger(value) || value <= 0 || value >= 65536) {
    throw new Error(`${DESKTOP_PORT_KEY} holds "${stored}", which is not a port number`);
  }

  return value;
}

async function readDesktopPortSetting(): Promise<string | null> {
  const row = await useStoreSql().get("SELECT value FROM kept_values WHERE key = ?", DESKTOP_PORT_KEY) as { value: string } | null;

  return row?.value ?? null;
}

export async function desktopTarget(): Promise<{ host: string; port: number }> {
  return { host: DESKTOP_HOST, port: await desktopPort() };
}
