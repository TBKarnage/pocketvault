import type { VirtualButton } from '@shared/systems.config';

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

export interface PublicLinkRoom {
  roomCode: string;
  createdAt: number;
  status: LinkRoomStatus;
  systemId: LinkSystemId;
  visibility: LinkRoomVisibility;
  host: LinkPeerInfo;
  partner: LinkPeerInfo | null;
}

export interface PartnerPayloadMsg {
  gameId: string;
  modId: string | null;
  romFileName: string;
  sramBase64: string | null;
}

export interface LinkClientCallbacks {
  onConnectionChange?: (connected: boolean) => void;
  onLobbyUpdate?: (rooms: PublicLinkRoom[]) => void;
  onRoomCreated?: (room: PublicLinkRoom) => void;
  onRoomJoined?: (room: PublicLinkRoom) => void;
  onPartnerJoined?: (room: PublicLinkRoom, partner: LinkPeerInfo) => void;
  onPartnerPayload?: (payload: PartnerPayloadMsg) => void;
  onSessionReady?: () => void;
  onRemoteStream?: (stream: MediaStream) => void;
  onRemoteInput?: (button: VirtualButton, pressed: boolean) => void;
  onPartnerSaveSync?: (sramBytes: Uint8Array) => void;
  onRequestSaveSync?: () => void;
  onPeerDisconnected?: (reason: string) => void;
  onError?: (message: string) => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export class LinkSessionClient {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private inputChannel: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private pingTimer: number | null = null;
  private callbacks: LinkClientCallbacks;
  private closed = false;

  constructor(callbacks: LinkClientCallbacks) {
    this.callbacks = callbacks;
  }

  connect(): void {
    this.closed = false;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/api/link/ws`;

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.callbacks.onConnectionChange?.(true);
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping' });
      }, 20_000);
    };

    ws.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      void this.handleMessage(msg);
    };

    ws.onclose = () => {
      this.callbacks.onConnectionChange?.(false);
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (!this.closed) {
        window.setTimeout(() => {
          if (!this.closed) this.connect();
        }, 2500);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    const type = String(msg.type || '');

    if (type === 'welcome' || type === 'lobby_update') {
      const rooms = (msg.rooms as PublicLinkRoom[]) || [];
      this.callbacks.onLobbyUpdate?.(rooms);
      return;
    }

    if (type === 'room_created') {
      this.callbacks.onRoomCreated?.(msg.room as PublicLinkRoom);
      return;
    }

    if (type === 'room_joined') {
      this.callbacks.onRoomJoined?.(msg.room as PublicLinkRoom);
      return;
    }

    if (type === 'partner_joined') {
      this.callbacks.onPartnerJoined?.(
        msg.room as PublicLinkRoom,
        msg.partner as LinkPeerInfo,
      );
      return;
    }

    if (type === 'partner_payload') {
      this.callbacks.onPartnerPayload?.({
        gameId: String(msg.gameId || ''),
        modId: msg.modId ? String(msg.modId) : null,
        romFileName: String(msg.romFileName || 'game.gba'),
        sramBase64: msg.sramBase64 ? String(msg.sramBase64) : null,
      });
      return;
    }

    if (type === 'session_ready') {
      this.callbacks.onSessionReady?.();
      return;
    }

    if (type === 'p2_input') {
      this.callbacks.onRemoteInput?.(
        msg.button as VirtualButton,
        Boolean(msg.pressed),
      );
      return;
    }

    if (type === 'partner_save_sync' && typeof msg.sramBase64 === 'string') {
      try {
        const bytes = base64ToUint8(msg.sramBase64);
        this.callbacks.onPartnerSaveSync?.(bytes);
      } catch {
        // ignore invalid base64
      }
      return;
    }

    if (type === 'request_save_sync') {
      this.callbacks.onRequestSaveSync?.();
      return;
    }

    if (type === 'peer_disconnected') {
      this.closeRtc();
      this.callbacks.onPeerDisconnected?.(String(msg.reason || 'Partner disconnected'));
      return;
    }

    if (type === 'error') {
      this.callbacks.onError?.(String(msg.message || 'Link Cable error'));
      return;
    }

    // WebRTC signaling messages
    if (type === 'rtc_offer' && msg.sdp) {
      await this.handleOffer(msg.sdp as RTCSessionDescriptionInit);
      return;
    }

    if (type === 'rtc_answer' && msg.sdp && this.pc) {
      await this.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
      await this.flushPendingIce();
      return;
    }

    if (type === 'rtc_ice' && msg.candidate) {
      const candidate = msg.candidate as RTCIceCandidateInit;
      if (this.pc && this.pc.remoteDescription) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // ignore transient ICE errors
        }
      } else {
        this.pendingIce.push(candidate);
      }
    }
  }

  private async flushPendingIce(): Promise<void> {
    if (!this.pc) return;
    for (const c of this.pendingIce) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // ignore
      }
    }
    this.pendingIce = [];
  }

  refreshLobby(): void {
    this.send({ type: 'list_rooms' });
  }

  createRoom(params: {
    profileId: string;
    displayName: string;
    avatarKey: string;
    gameId: string;
    gameTitle: string;
    modId: string | null;
    modName: string | null;
    systemId: LinkSystemId;
    visibility: LinkRoomVisibility;
  }): void {
    this.send({ type: 'create_room', ...params });
  }

  joinRoom(params: {
    roomCode: string;
    profileId: string;
    displayName: string;
    avatarKey: string;
    gameId: string;
    gameTitle: string;
    modId: string | null;
    modName: string | null;
    systemId: LinkSystemId;
  }): void {
    this.send({ type: 'join_room', ...params });
  }

  sendPartnerPayload(payload: PartnerPayloadMsg): void {
    this.send({ type: 'partner_payload', ...payload });
  }

  sendSessionReady(): void {
    this.send({ type: 'session_ready' });
  }

  sendPartnerSaveSync(sramBytes: Uint8Array): void {
    this.send({
      type: 'partner_save_sync',
      sramBase64: uint8ToBase64(sramBytes),
    });
  }

  requestSaveSync(): void {
    this.send({ type: 'request_save_sync' });
  }

  sendP2Input(button: VirtualButton, pressed: boolean): void {
    const payload = JSON.stringify({ b: button, p: pressed ? 1 : 0 });
    if (this.inputChannel && this.inputChannel.readyState === 'open') {
      try {
        this.inputChannel.send(payload);
        return;
      } catch {
        // fall through to WebSocket fallback
      }
    }
    this.send({ type: 'p2_input', button, pressed });
  }

  /**
   * Called by the Host once mGBA dual-console is booted and partnerCanvas is ready.
   * Captures the P2 canvas stream at 30fps and sends a WebRTC offer to the Partner.
   */
  async startHostWebRtc(partnerCanvas: HTMLCanvasElement): Promise<void> {
    this.closeRtc();

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;

    const stream = partnerCanvas.captureStream(30);
    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }

    const dc = pc.createDataChannel('pv-link-input', { ordered: true });
    this.inputChannel = dc;
    dc.onmessage = (ev) => {
      try {
        const data = JSON.parse(String(ev.data)) as { b: VirtualButton; p: number };
        this.callbacks.onRemoteInput?.(data.b, Boolean(data.p));
      } catch {
        // ignore
      }
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.send({ type: 'rtc_ice', candidate: ev.candidate.toJSON() });
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.send({ type: 'rtc_offer', sdp: pc.localDescription });
  }

  private async handleOffer(sdp: RTCSessionDescriptionInit): Promise<void> {
    this.closeRtc();

    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc = pc;

    pc.ontrack = (ev) => {
      if (ev.streams && ev.streams[0]) {
        this.callbacks.onRemoteStream?.(ev.streams[0]);
      } else {
        const ms = new MediaStream([ev.track]);
        this.callbacks.onRemoteStream?.(ms);
      }
    };

    pc.ondatachannel = (ev) => {
      this.inputChannel = ev.channel;
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.send({ type: 'rtc_ice', candidate: ev.candidate.toJSON() });
      }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushPendingIce();
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.send({ type: 'rtc_answer', sdp: pc.localDescription });
  }

  leaveRoom(): void {
    this.closeRtc();
    this.send({ type: 'leave_room' });
  }

  closeRtc(): void {
    this.pendingIce = [];
    if (this.inputChannel) {
      try {
        this.inputChannel.close();
      } catch {
        // ignore
      }
      this.inputChannel = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
  }

  destroy(): void {
    this.closed = true;
    this.closeRtc();
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
