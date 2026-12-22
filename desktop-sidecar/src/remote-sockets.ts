import { guardUpgrade } from "./guard";

// The sidecar's websockets (docs/remote.md, 「The boundary」): one server answers them all, so each endpoint
// says which paths are its own, and a path no endpoint claims is refused.

export interface SocketPeerLike {
  id: string;
  request: { url: string };
  send: (data: unknown) => unknown;
  close: (code?: number, reason?: string) => void;
}

export interface SocketMessageLike {
  uint8Array: () => Uint8Array;
}

export interface SocketEndpoint {
  // The path, without the query.
  claims: (path: string) => boolean;
  open: (peer: SocketPeerLike) => unknown;
  message: (peer: SocketPeerLike, message: SocketMessageLike) => unknown;
  close: (peer: SocketPeerLike) => unknown;
}

interface UpgradeLike {
  url: string;
  headers: Headers;
}

// One parameter of a socket's address, or null where it has none.
export function queryOf(url: string, name: string): string | null {
  try {
    return new URL(url, "http://localhost").searchParams.get(name);
  } catch {
    return null;
  }
}

export function createSocketHooks(options: { endpoints: () => SocketEndpoint[] }) {
  function endpointOf(url: string): SocketEndpoint | undefined {
    const path = new URL(url, "http://localhost").pathname;

    return options.endpoints().find((one) => one.claims(path));
  }

  return {
    async upgrade(request: UpgradeLike): Promise<void> {
      if (!endpointOf(request.url)) throw new Response("Not Found", { status: 404 });

      await guardUpgrade(request);
    },
    open(peer: SocketPeerLike) {
      return endpointOf(peer.request.url)?.open(peer);
    },
    message(peer: SocketPeerLike, message: SocketMessageLike) {
      return endpointOf(peer.request.url)?.message(peer, message);
    },
    close(peer: SocketPeerLike) {
      return endpointOf(peer.request.url)?.close(peer);
    }
  };
}
