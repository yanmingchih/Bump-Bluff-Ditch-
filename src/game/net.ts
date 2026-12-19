import type { SceneId } from './scenes';
import type { PlayerInput, PlayerSlot, SimState } from './sim';

export interface RoomInfo {
  code: string;
  slot: PlayerSlot;
  sceneId: SceneId;
  peerCount: number;
  phase: 'lobby' | 'countdown' | 'playing' | 'gameover';
}

export interface NetCallbacks {
  onOpen: () => void;
  onClose: () => void;
  onError: (msg: string) => void;
  onRoomState: (info: RoomInfo) => void;
  onCountdown: (count: number, sceneId: SceneId) => void;
  onSnapshot: (state: SimState) => void;
  onPeerLeft: () => void;
}

/**
 * Delta-sending WebSocket client for Online 2P rooms.
 * Only transmits player input when movement/charge/action actually changes
 * to keep mobile radio and battery usage minimal.
 */
export class OnlineClient {
  private ws: WebSocket | null = null;
  private cb: NetCallbacks;
  private lastSentKey = '';

  constructor(cb: NetCallbacks) {
    this.cb = cb;
  }

  connect(onReady?: () => void): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.ws.readyState === WebSocket.OPEN && onReady) onReady();
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    this.ws = ws;
    this.lastSentKey = '';

    ws.onopen = () => {
      this.cb.onOpen();
      if (onReady) onReady();
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.cb.onClose();
    };
    ws.onerror = () => {
      this.cb.onError('無法連線到對戰伺服器，請稍後再試。');
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'room:state') {
          this.cb.onRoomState({
            code: String(msg.code || ''),
            slot: (msg.slot === 'p2' ? 'p2' : 'p1') as PlayerSlot,
            sceneId: (msg.sceneId as SceneId) || 'street',
            peerCount: Number(msg.peerCount || 1),
            phase: (msg.phase as RoomInfo['phase']) || 'lobby',
          });
        } else if (msg.type === 'game:countdown') {
          this.cb.onCountdown(Number(msg.count || 0), (msg.sceneId as SceneId) || 'street');
        } else if (msg.type === 'game:snapshot' && msg.state) {
          this.cb.onSnapshot(msg.state as SimState);
        } else if (msg.type === 'room:peer_left') {
          this.cb.onPeerLeft();
        } else if (msg.type === 'error') {
          this.cb.onError(String(msg.message || '連線發生錯誤'));
        }
      } catch {
        // ignore malformed packets
      }
    };
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  createRoom(sceneId: SceneId): void {
    this.connect(() => this.send({ type: 'room:create', sceneId }));
  }

  joinRoom(code: string): void {
    const clean = code.trim().toUpperCase();
    if (!clean) {
      this.cb.onError('請輸入 4 碼房間代碼');
      return;
    }
    this.connect(() => this.send({ type: 'room:join', code: clean }));
  }

  setScene(sceneId: SceneId): void {
    this.send({ type: 'room:scene', sceneId });
  }

  rematch(sceneId: SceneId): void {
    this.lastSentKey = '';
    this.send({ type: 'room:rematch', sceneId });
  }

  sendInput(inp: PlayerInput): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const mx = Math.round(inp.mx * 10) / 10;
    const mz = Math.round(inp.mz * 10) / 10;
    const tx = inp.targetX != null ? Math.round(inp.targetX * 20) / 20 : null;
    const tz = inp.targetZ != null ? Math.round(inp.targetZ * 20) / 20 : null;
    const hasOneShot = Boolean(inp.dash || inp.taunt || inp.trick);
    const key = `${mx}|${mz}|${tx ?? ''}|${tz ?? ''}|${inp.charging ? 1 : 0}`;
    if (!hasOneShot && key === this.lastSentKey) return;
    this.lastSentKey = key;

    this.send({
      type: 'player:input',
      mx,
      mz,
      tx,
      tz,
      ch: inp.charging,
      dash: inp.dash,
      taunt: inp.taunt,
      trick: inp.trick,
    });
  }

  leave(): void {
    this.send({ type: 'room:leave' });
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.lastSentKey = '';
  }
}
