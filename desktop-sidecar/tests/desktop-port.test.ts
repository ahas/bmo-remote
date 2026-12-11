import { expect, test } from "bun:test";

// The sidecar's settings are read when the socket's module loads, so the environment is written before it does.
process.env.BMO_REMOTE_DESKTOP_HOST = "127.0.0.1";
process.env.BMO_REMOTE_DESKTOP_PORT = "3389";

const { desktopPort } = await import("../src/remote-desktop-socket");

test("a stored port is the port dialled, and none stored is the setting's port", async () => {
  expect(await desktopPort(() => "3390")).toBe(3390);
  expect(await desktopPort(async () => "3390")).toBe(3390);
  expect(await desktopPort(() => null)).toBe(3389);
});

test("a store that cannot be read refuses, naming desktop_port", async () => {
  await expect(desktopPort(() => {
    throw new Error("database is locked");
  })).rejects.toThrow("desktop_port could not be read from the store: database is locked");
  await expect(desktopPort(() => Promise.reject(new Error("no such table")))).rejects.toThrow("desktop_port could not be read");
});

test("a stored value that is no port number refuses, naming the value", async () => {
  for (const stored of ["tester", "", "0", "65536", "33.5", "-1"]) {
    await expect(desktopPort(() => stored)).rejects.toThrow(`desktop_port holds "${stored}", which is not a port number`);
  }
});
