import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from '@fastify/websocket';

export type LinkSystemId = 'gb' | 'gbc' | 'gba';
export type LinkRoomVisibility = 'lobby' | 'private';
export type LinkRoomStatus = 'waiting' | 'linking' | 'active';

export interface LinkPeerInfo {
  clientId: string;
  userId: string;
  profileId: string;
  displayName: string;
  avatarKey: string;
  gameId: string;
  gameTitle: string;
  modId: string | null;
  modName: string | null;
  systemId: LinkSystemId;
}

interface InternalPeer extends LinkPeerInfo {
  socket: WebSocket;
}

interface InternalRoom {
  roomCode: string;
  createdAt: number;
  status: LinkRoomStatus;
  systemId: LinkSystemId;
  visibility: LinkRoomVisibility;
  host: InternalPeer;
  partner: InternalPeer | null;
}

export interface PublicLinkRoom {
  roomCode: string;
  createdAt: number;
  status: LinkRoomStatus;
  systemId: LinkSystemId;
  visibility: LinkRoomVisibility;
  host: LinkPeerInfo;
  partner: LinkPeerInfo | null;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existing: Map<string, InternalRoom>): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!existing.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function systemsCompatible(a: LinkSystemId, b: LinkSystemId): boolean {
  if (a === 'gba' || b === 'gba') return a === b;
  // GB and GBC cartridges can link with each other (e.g. Gen 1/2 Pokemon)
  return true;
}

function toPublicPeer(peer: InternalPeer): LinkPeerInfo {
  return {
    clientId: peer.clientId,
    userId: peer.userId,
    profileId: peer.profileId,
    displayName: peer.displayName,
    avatarKey: peer.avatarKey,
    gameId: peer.gameId,
    gameTitle: peer.gameTitle,
    modId: peer.modId,
    modName: peer.modName,
    systemId: peer.systemId,
  };
}

function toPublicRoom(room: InternalRoom): PublicLinkRoom {
  return {
    roomCode: room.roomCode,
    createdAt: room.createdAt,
    status: room.status,
    systemId: room.systemId,
    visibility: room.visibility,
    host: toPublicPeer(room.host),
    partner: room.partner ? toPublicPeer(room.partner) : null,
  };
}

function safeSend(socket: WebSocket, payload: unknown): void {
  if (socket.readyState === 1) {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket race
    }
  }
}

export async function linkRoutes(app: FastifyInstance): Promise<void> {
  const rooms = new Map<string, InternalRoom>();
  const socketToRoom = new Map<WebSocket, string>();
  const lobbyWatchers = new Set<WebSocket>();

  const getPublicLobbyRooms = (): PublicLinkRoom[] => {
    const list: PublicLinkRoom[] = [];
    for (const room of rooms.values()) {
      if (room.visibility === 'lobby' && room.status === 'waiting') {
        list.push(toPublicRoom(room));
      }
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  };

  const broadcastLobby = (): void => {
    const payload = {
      type: 'lobby_update',
      rooms: getPublicLobbyRooms(),
    };
    for (const ws of Array.from(lobbyWatchers)) {
      if (ws.readyState !== 1) {
        lobbyWatchers.delete(ws);
        continue;
      }
      safeSend(ws, payload);
    }
  };

  const leaveCurrentRoom = (socket: WebSocket, reason = 'Peer disconnected'): void => {
    const code = socketToRoom.get(socket);
    if (!code) return;
    socketToRoom.delete(socket);

    const room = rooms.get(code);
    if (!room) return;

    if (room.host.socket === socket) {
      // Host left: notify partner and close room
      if (room.partner) {
        socketToRoom.delete(room.partner.socket);
        safeSend(room.partner.socket, {
          type: 'peer_disconnected',
          role: 'host',
          reason,
        });
      }
      rooms.delete(code);
    } else if (room.partner && room.partner.socket === socket) {
      // Partner left: notify host and close room
      room.partner = null;
      socketToRoom.delete(room.host.socket);
      safeSend(room.host.socket, {
        type: 'peer_disconnected',
        role: 'partner',
        reason,
      });
      rooms.delete(code);
    }

    broadcastLobby();
  };

  // REST snapshot of devices currently looking for a Link Cable partner
  app.get('/api/link/rooms', async () => {
    return {
      rooms: getPublicLobbyRooms(),
    };
  });

  // WebSocket endpoint for live lobby updates, room pairing, save handoff, and WebRTC signaling
  app.get('/api/link/ws', { websocket: true }, (socket, request) => {
    const authUser = request.authUser;
    if (!authUser) {
      safeSend(socket, { type: 'error', message: 'Unauthorized' });
      socket.close(1008, 'Unauthorized');
      return;
    }

    const clientId = crypto.randomUUID();
    lobbyWatchers.add(socket);

    // Send immediate welcome + current lobby list
    safeSend(socket, {
      type: 'welcome',
      clientId,
      rooms: getPublicLobbyRooms(),
    });

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      let msg: Record<string, unknown>;
      try {
        const text =
          typeof raw === 'string'
            ? raw
            : Array.isArray(raw)
              ? Buffer.concat(raw).toString('utf8')
              : Buffer.from(raw as ArrayBuffer).toString('utf8');
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        safeSend(socket, { type: 'error', message: 'Invalid JSON payload' });
        return;
      }

      const type = String(msg.type || '');

      if (type === 'ping') {
        safeSend(socket, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'list_rooms') {
        safeSend(socket, { type: 'lobby_update', rooms: getPublicLobbyRooms() });
        return;
      }

      if (type === 'create_room') {
        leaveCurrentRoom(socket, 'Host started a new room');

        const systemId = msg.systemId as LinkSystemId;
        if (!['gb', 'gbc', 'gba'].includes(systemId)) {
          safeSend(socket, { type: 'error', message: 'Invalid systemId' });
          return;
        }

        const visibility: LinkRoomVisibility =
          msg.visibility === 'private' ? 'private' : 'lobby';
        const roomCode = generateRoomCode(rooms);

        const host: InternalPeer = {
          clientId,
          userId: authUser.id,
          profileId: String(msg.profileId || ''),
          displayName: String(msg.displayName || 'Player 1').slice(0, 48),
          avatarKey: String(msg.avatarKey || 'pikachu'),
          gameId: String(msg.gameId || ''),
          gameTitle: String(msg.gameTitle || 'Unknown Game').slice(0, 100),
          modId: msg.modId ? String(msg.modId) : null,
          modName: msg.modName ? String(msg.modName).slice(0, 80) : null,
          systemId,
          socket,
        };

        const room: InternalRoom = {
          roomCode,
          createdAt: Date.now(),
          status: 'waiting',
          systemId,
          visibility,
          host,
          partner: null,
        };

        rooms.set(roomCode, room);
        socketToRoom.set(socket, roomCode);

        safeSend(socket, {
          type: 'room_created',
          roomCode,
          room: toPublicRoom(room),
        });
        broadcastLobby();
        return;
      }

      if (type === 'join_room') {
        leaveCurrentRoom(socket, 'Joined another room');

        const roomCode = String(msg.roomCode || '')
          .trim()
          .toUpperCase();
        const room = rooms.get(roomCode);
        if (!room) {
          safeSend(socket, {
            type: 'error',
            code: 'ROOM_NOT_FOUND',
            message: `Room "${roomCode}" was not found or has expired.`,
          });
          return;
        }
        if (room.status !== 'waiting' || room.partner) {
          safeSend(socket, {
            type: 'error',
            code: 'ROOM_FULL',
            message: 'This Link Cable room already has a partner connected.',
          });
          return;
        }

        const systemId = msg.systemId as LinkSystemId;
        if (!['gb', 'gbc', 'gba'].includes(systemId)) {
          safeSend(socket, { type: 'error', message: 'Invalid systemId' });
          return;
        }
        if (!systemsCompatible(room.systemId, systemId)) {
          safeSend(socket, {
            type: 'error',
            code: 'SYSTEM_MISMATCH',
            message: `Cannot link ${systemId.toUpperCase()} with ${room.systemId.toUpperCase()}.`,
          });
          return;
        }

        const partner: InternalPeer = {
          clientId,
          userId: authUser.id,
          profileId: String(msg.profileId || ''),
          displayName: String(msg.displayName || 'Player 2').slice(0, 48),
          avatarKey: String(msg.avatarKey || 'eevee'),
          gameId: String(msg.gameId || ''),
          gameTitle: String(msg.gameTitle || 'Unknown Game').slice(0, 100),
          modId: msg.modId ? String(msg.modId) : null,
          modName: msg.modName ? String(msg.modName).slice(0, 80) : null,
          systemId,
          socket,
        };

        room.partner = partner;
        room.status = 'linking';
        socketToRoom.set(socket, roomCode);

        const publicRoom = toPublicRoom(room);
        safeSend(room.host.socket, {
          type: 'partner_joined',
          room: publicRoom,
          partner: toPublicPeer(partner),
        });
        safeSend(socket, {
          type: 'room_joined',
          room: publicRoom,
        });
        broadcastLobby();
        return;
      }

      if (type === 'leave_room') {
        leaveCurrentRoom(socket, 'Partner left the Link Cable session');
        return;
      }

      // Peer-to-peer relayed messages within an active room
      const roomCode = socketToRoom.get(socket);
      if (!roomCode) return;
      const room = rooms.get(roomCode);
      if (!room || !room.partner) return;

      const isHost = room.host.socket === socket;
      const peerSocket = isHost ? room.partner.socket : room.host.socket;

      if (
        type === 'partner_payload' ||
        type === 'session_ready' ||
        type === 'rtc_offer' ||
        type === 'rtc_answer' ||
        type === 'rtc_ice' ||
        type === 'p2_input' ||
        type === 'partner_save_sync' ||
        type === 'request_save_sync'
      ) {
        if (type === 'session_ready' && isHost) {
          room.status = 'active';
        }
        safeSend(peerSocket, {
          ...msg,
          fromRole: isHost ? 'host' : 'partner',
        });
      }
    });

    socket.on('close', () => {
      lobbyWatchers.delete(socket);
      leaveCurrentRoom(socket, 'Peer closed connection');
    });

    socket.on('error', () => {
      lobbyWatchers.delete(socket);
      leaveCurrentRoom(socket, 'Peer connection error');
    });
  });
}
