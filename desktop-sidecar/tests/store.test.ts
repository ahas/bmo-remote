import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The sidecar's settings are read when the socket's module loads, so the environment is written before it does.
const folder = mkdtempSync(join(tmpdir(), "bmo-remote-store-"));

process.env.BMO_REMOTE_STORE_PATH = join(folder, "remote.db");
process.env.BMO_REMOTE_DESKTOP_HOST = "127.0.0.1";
process.env.BMO_REMOTE_DESKTOP_PORT = "3389";

// The store as the service leaves it: in WAL mode, its writer still open.
const service = new Database(process.env.BMO_REMOTE_STORE_PATH);

service.run("PRAGMA journal_mode = WAL");
service.run("CREATE TABLE kept_values (key TEXT PRIMARY KEY, value TEXT)");

const { desktopPort } = await import("../src/remote-desktop-socket");

afterAll(() => {
  service.close();
  rmSync(folder, { recursive: true, force: true });
});

test("the port is read from the store's file", async () => {
  expect(await desktopPort()).toBe(3389);

  service.run("INSERT INTO kept_values (key, value) VALUES ('desktop_port', '3390')");

  expect(await desktopPort()).toBe(3390);
});
