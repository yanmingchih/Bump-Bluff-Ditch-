import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import { SCENES, type SceneId } from './src/game/scenes.ts';
import {
  createSimState,
  emptyInput,
  stepSim,
  type DashTrigger,
  type PlayerInput,
  type PlayerSlot,
  type SimState,
} from './src/game/sim.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const TICK_HZ = 20;
const TICK_MS = 1000 / TICK_HZ;
const VALID_SCENES = new Set<string>(Object.keys(SCENES));

interface Room {
  code: string;
  sceneId: SceneId;
  p1: WebSocket | null;
  p2: WebSocket | null;
  phase: 'lobby' | 'countdown' | 'playing' | 'gameover';
  countdown: number;
  sim: SimState;
  in1: PlayerInput;
  in2: PlayerInput;
  lastActive: number;
}

const rooms = new Map<string, Room>();

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

function sendJson(ws: WebSocket | null, payload: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoomState(room: Room): void {
  const peerCount = (room.p1 ? 1 : 0) + (room.p2 ? 1 : 0);
  if (room.p1) {
    sendJson(room.p1, {
      type: 'room:state',
      code: room.code,
      slot: 'p1' as PlayerSlot,
      sceneId: room.sceneId,
      peerCount,
      phase: room.phase,
    });
  }
  if (room.p2) {
    sendJson(room.p2, {
      type: 'room:state',
      code: room.code,
      slot: 'p2' as PlayerSlot,
      sceneId: room.sceneId,
      peerCount,
      phase: room.phase,
    });
  }
}

function startCountdown(room: Room): void {
  room.sim = createSimState('ONLINE_2P', room.sceneId);
  room.in1 = emptyInput();
  room.in2 = emptyInput();
  room.phase = 'countdown';
  room.countdown = 3;
  broadcastRoomState(room);
  sendJson(room.p1, { type: 'game:countdown', count: 3, sceneId: room.sceneId });
  sendJson(room.p2, { type: 'game:countdown', count: 3, sceneId: room.sceneId });
}

function clampNum(v: unknown, lo: number, hi: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  return n < lo ? lo : n > hi ? hi : n;
}

function parseDash(raw: unknown): DashTrigger | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  return {
    dirX: clampNum(obj.dirX, -1, 1),
    dirZ: clampNum(obj.dirZ, -1, 1),
    power: clampNum(obj.power, 0.25, 1),
  };
}

// Single lightweight 20Hz tick loop for all active online rooms
let countdownAcc = 0;
setInterval(() => {
  const now = Date.now();
  countdownAcc += TICK_MS;

  for (const [code, room] of rooms) {
    if (!room.p1 && !room.p2) {
      rooms.delete(code);
      continue;
    }
    if (now - room.lastActive > 15 * 60 * 1000) {
      rooms.delete(code);
      continue;
    }

    if (room.phase === 'countdown') {
      if (countdownAcc >= 900) {
        room.countdown -= 1;
        if (room.countdown > 0) {
          sendJson(room.p1, { type: 'game:countdown', count: room.countdown, sceneId: room.sceneId });
          sendJson(room.p2, { type: 'game:countdown', count: room.countdown, sceneId: room.sceneId });
        } else {
          room.phase = 'playing';
          broadcastRoomState(room);
        }
      }
      continue;
    }

    if (room.phase !== 'playing') continue;

    // Step authoritative physics at 2 substeps per 50ms tick for crisp collision precision
    const subDt = TICK_MS / 1000 / 2;
    const allEvents = [];
    stepSim(room.sim, subDt, room.in1, room.in2);
    allEvents.push(...room.sim.events);
    // Clear one-shot triggers after first substep
    room.in1.dash = null;
    room.in1.taunt = false;
    room.in1.trick = false;
    room.in2.dash = null;
    room.in2.taunt = false;
    room.in2.trick = false;

    if (!room.sim.finished) {
      stepSim(room.sim, subDt, room.in1, room.in2);
      allEvents.push(...room.sim.events);
    }

    room.sim.events = allEvents;
    const snap = { type: 'game:snapshot', state: room.sim };
    sendJson(room.p1, snap);
    sendJson(room.p2, snap);

    if (room.sim.finished) {
      room.phase = 'gameover';
      broadcastRoomState(room);
    }
  }

  if (countdownAcc >= 900) countdownAcc = 0;
}, TICK_MS);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  wss.on('connection', (ws) => {
    let myRoom: Room | null = null;
    let mySlot: PlayerSlot | null = null;

    const detachFromRoom = () => {
      if (!myRoom || !mySlot) return;
      const room = myRoom;
      if (mySlot === 'p1' && room.p1 === ws) room.p1 = null;
      if (mySlot === 'p2' && room.p2 === ws) room.p2 = null;

      // Promote remaining peer or notify disconnect
      const remaining = room.p1 || room.p2;
      if (!remaining) {
        rooms.delete(room.code);
      } else {
        room.phase = 'lobby';
        if (!room.p1 && room.p2) {
          room.p1 = room.p2;
          room.p2 = null;
        }
        sendJson(room.p1, { type: 'room:peer_left' });
        broadcastRoomState(room);
      }
      myRoom = null;
      mySlot = null;
    };

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;
      if (type === 'room:create') {
        detachFromRoom();
        const sceneId: SceneId =
          typeof msg.sceneId === 'string' && VALID_SCENES.has(msg.sceneId)
            ? (msg.sceneId as SceneId)
            : 'street';
        const code = makeRoomCode();
        const room: Room = {
          code,
          sceneId,
          p1: ws,
          p2: null,
          phase: 'lobby',
          countdown: 0,
          sim: createSimState('ONLINE_2P', sceneId),
          in1: emptyInput(),
          in2: emptyInput(),
          lastActive: Date.now(),
        };
        rooms.set(code, room);
        myRoom = room;
        mySlot = 'p1';
        broadcastRoomState(room);
      } else if (type === 'room:join') {
        detachFromRoom();
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'error', message: '找不到這個房間代碼，請確認是否輸入正確。' });
          return;
        }
        if (room.p1 && room.p2) {
          sendJson(ws, { type: 'error', message: '房間已經滿了（最多 2 人互擠）。' });
          return;
        }
        room.lastActive = Date.now();
        if (!room.p1) {
          room.p1 = ws;
          mySlot = 'p1';
        } else {
          room.p2 = ws;
          mySlot = 'p2';
        }
        myRoom = room;
        broadcastRoomState(room);
        if (room.p1 && room.p2) {
          startCountdown(room);
        }
      } else if (type === 'room:scene' && myRoom && mySlot === 'p1') {
        const sceneId = msg.sceneId;
        if (typeof sceneId === 'string' && VALID_SCENES.has(sceneId)) {
          myRoom.sceneId = sceneId as SceneId;
          myRoom.lastActive = Date.now();
          broadcastRoomState(myRoom);
        }
      } else if (type === 'room:rematch' && myRoom && myRoom.p1 && myRoom.p2) {
        const sceneId = msg.sceneId;
        if (typeof sceneId === 'string' && VALID_SCENES.has(sceneId)) {
          myRoom.sceneId = sceneId as SceneId;
        }
        myRoom.lastActive = Date.now();
        startCountdown(myRoom);
      } else if (type === 'room:leave') {
        detachFromRoom();
      } else if (type === 'player:input' && myRoom && mySlot && myRoom.phase === 'playing') {
        myRoom.lastActive = Date.now();
        const target = mySlot === 'p1' ? myRoom.in1 : myRoom.in2;
        target.mx = clampNum(msg.mx, -1, 1);
        target.mz = clampNum(msg.mz, -1, 1);
        target.targetX = typeof msg.tx === 'number' && Number.isFinite(msg.tx) ? clampNum(msg.tx, -1.5, 1.5) : null;
        target.targetZ = typeof msg.tz === 'number' && Number.isFinite(msg.tz) ? clampNum(msg.tz, -3.2, 3.2) : null;
        target.charging = Boolean(msg.ch);
        const dash = parseDash(msg.dash);
        if (dash) target.dash = dash;
        if (msg.taunt) target.taunt = true;
        if (msg.trick) target.trick = true;
      }
    });

    ws.on('close', detachFromRoom);
    ws.on('error', detachFromRoom);
  });

  const distPath = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distPath, 'index.html');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.K_SERVICE) ||
    process.env.npm_lifecycle_event === 'start';
  const useDist = isProd && fs.existsSync(distIndex);

  if (!useDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      plugins: [
        {
          name: 'strip-vite-client-no-hmr',
          transformIndexHtml: {
            order: 'post',
            handler(html: string) {
              return html.replace(/<script[^>]*src="\/@vite\/client"[^>]*><\/script>\s*/g, '');
            },
          },
        },
      ],
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });

    // Prevent module imports of /@vite/client from opening a failing HMR WebSocket
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheets = new Map();
export function updateStyle(id, content) {
  let style = sheets.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheets.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheets.get(id);
  if (style) {
    style.remove();
    sheets.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true })
    );
    app.use(
      '/src/assets',
      express.static(path.join(distPath, 'src/assets'), { maxAge: '7d' }),
      express.static(path.resolve(__dirname, 'src/assets'), { maxAge: '7d' })
    );
    app.use(express.static(distPath, { index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(distIndex);
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} (${useDist ? 'production' : 'dev'})`);
  });
}

void startServer();
