import { TPKT_VERSION, fastPathUpdates } from "./rdp-framing";
import { pointerMessage, readPointerUpdate } from "./rdp-pointers";
import { queryOf } from "./remote-sockets";

import type { SocketPeerLike } from "./remote-sockets";

// A pointer channel's name: what the page makes up for one connection.
const POINTER_ID = /^[a-z0-9]{8,40}$/;

export function pointerChannelOf(url: string): string | null {
  const id = queryOf(url, "pointer");

  return id !== null && POINTER_ID.test(id) ? id : null;
}

// The pointer sockets by channel (docs/remote.md, 「The pointer」): a desktop connection publishes
// the shapes it reads to the channel its page named, and the page's pointer socket listens there.
export function createPointerChannels() {
  const listeners = new Map<string, Set<SocketPeerLike>>();

  return {
    listen(id: string, peer: SocketPeerLike): void {
      const set = listeners.get(id) ?? new Set();

      set.add(peer);
      listeners.set(id, set);
    },
    leave(id: string, peer: SocketPeerLike): void {
      const set = listeners.get(id);

      set?.delete(peer);

      if (set?.size === 0) listeners.delete(id);
    },
    publish(id: string, message: string): void {
      for (const peer of listeners.get(id) ?? []) peer.send(message);
    }
  };
}

export type PointerChannels = ReturnType<typeof createPointerChannels>;

// Every pointer shape in a PDU the server sent, as messages for the page. The pointer is read on the
// fast path only, so a slow-path PDU, which starts with the TPKT version, is passed over.
export function pointerMessages(pdu: Uint8Array): string[] {
  if (pdu[0] === TPKT_VERSION) return [];

  const out: string[] = [];

  for (const update of fastPathUpdates(pdu) ?? []) {
    if (update.fragmentation !== 0 || update.compressed) continue;

    const shape = readPointerUpdate(update.code, update.data);

    if (shape) out.push(pointerMessage(shape));
  }

  return out;
}

// The page's pointer socket: it names its channel and only listens. A socket naming no valid
// channel is closed at once.
export function createPointerSocket(pointers: () => PointerChannels) {
  const joined = new Map<string, string>();

  return {
    open(peer: SocketPeerLike): void {
      const id = pointerChannelOf(peer.request.url);

      if (id === null) {
        peer.close(1008, "no pointer channel");

        return;
      }

      joined.set(peer.id, id);
      pointers().listen(id, peer);
    },
    message(): void {},
    close(peer: SocketPeerLike): void {
      const id = joined.get(peer.id);

      joined.delete(peer.id);

      if (id !== undefined) pointers().leave(id, peer);
    }
  };
}
