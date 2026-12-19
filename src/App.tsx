import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Copy,
  Check,
  Heart,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  MessageSquare,
  Volume2,
  VolumeX,
  Users,
  Wifi,
  User,
} from 'lucide-react';
import { SoundFX } from './game/audio';
import { OnlineClient, type RoomInfo } from './game/net';
import { StreetRenderer, type GestureCue } from './game/renderer';
import { SCENE_LIST, SCENES, type SceneId } from './game/scenes';
import {
  createSimState,
  emptyInput,
  stepPreview,
  stepSim,
  type DashTrigger,
  type GameMode,
  type PlayerInput,
  type PlayerSlot,
  type SimState,
} from './game/sim';
import { loadStats, saveStats, type SavedStats } from './game/storage';

type AppPhase = 'title' | 'playing' | 'paused' | 'gameover';

interface HudSnapshot {
  p1Hp: number;
  p1MaxHp: number;
  p1Score: number;
  p1Combo: number;
  p2Hp: number;
  p2MaxHp: number;
  p2Score: number;
  p2Grudge: number;
  p2Telegraph: boolean;
  trickCd: number; // rounded to 0.1s
  tauntCd: number;
}

interface SummarySnapshot {
  mode: GameMode;
  sceneId: SceneId;
  winner: PlayerSlot | null;
  localSlot: PlayerSlot;
  p1Score: number;
  p1MaxCombo: number;
  p1Pranks: number;
  p1Traps: number;
  p1Sneaks: number;
  p2Score: number;
  p2Pranks: number;
  p2Traps: number;
  isNewBest: boolean;
}

const HOLD_CHARGE_MS = 155;
const MAX_CHARGE_MS = 980;
const DRAG_DEADZONE = 12;

export default function App() {
  const [phase, setPhase] = useState<AppPhase>('title');
  const [mode, setMode] = useState<GameMode>('SOLO');
  const [sceneId, setSceneId] = useState<SceneId>('street');
  const [stats, setStats] = useState<SavedStats>(() => loadStats());
  const [hud, setHud] = useState<HudSnapshot>({
    p1Hp: 3,
    p1MaxHp: 3,
    p1Score: 0,
    p1Combo: 0,
    p2Hp: 5,
    p2MaxHp: 5,
    p2Score: 0,
    p2Grudge: 0,
    p2Telegraph: false,
    trickCd: 0,
    tauntCd: 0,
  });
  const [summary, setSummary] = useState<SummarySnapshot | null>(null);

  // Online room state
  const [roomInfo, setRoomInfo] = useState<RoomInfo | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [netError, setNetError] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [copied, setCopied] = useState(false);

  // Isolated refs (decoupled from React 60Hz loop!)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<StreetRenderer | null>(null);
  const audioRef = useRef<SoundFX | null>(null);
  const netRef = useRef<OnlineClient | null>(null);
  const simRef = useRef<SimState>(createSimState('SOLO', 'street'));

  const phaseRef = useRef<AppPhase>('title');
  const modeRef = useRef<GameMode>('SOLO');
  const sceneRef = useRef<SceneId>('street');
  const localSlotRef = useRef<PlayerSlot>('p1');
  const statsRef = useRef<SavedStats>(stats);
  const hudRef = useRef<HudSnapshot>(hud);

  // Keyboard + Gesture input refs
  const keysRef = useRef<Set<string>>(new Set());
  const kbChargeRef = useRef<{ p1: boolean; p2: boolean }>({ p1: false, p2: false });
  const pendingDashRef = useRef<{ p1: DashTrigger | null; p2: DashTrigger | null }>({
    p1: null,
    p2: null,
  });
  const pendingTauntRef = useRef<{ p1: boolean; p2: boolean }>({ p1: false, p2: false });
  const pendingTrickRef = useRef<{ p1: boolean; p2: boolean }>({ p1: false, p2: false });

  // Unified mobile touch / desktop mouse gesture tracker
  const pointerRef = useRef<{
    id: number | null;
    startX: number;
    startY: number;
    currX: number;
    currY: number;
    startTime: number;
    moved: boolean;
    charging: boolean;
    mx: number;
    mz: number;
  }>({
    id: null,
    startX: 0,
    startY: 0,
    currX: 0,
    currY: 0,
    startTime: 0,
    moved: false,
    charging: false,
    mx: 0,
    mz: 0,
  });

  // Sync body dataset.state for accessibility & testing
  useEffect(() => {
    phaseRef.current = phase;
    document.body.dataset.state = phase;
  }, [phase]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    sceneRef.current = sceneId;
    if (phaseRef.current === 'title') {
      simRef.current.sceneId = sceneId;
    }
  }, [sceneId]);

  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  const clearInputs = useCallback(() => {
    keysRef.current.clear();
    kbChargeRef.current.p1 = false;
    kbChargeRef.current.p2 = false;
    pendingDashRef.current.p1 = null;
    pendingDashRef.current.p2 = null;
    pendingTauntRef.current.p1 = false;
    pendingTauntRef.current.p2 = false;
    pendingTrickRef.current.p1 = false;
    pendingTrickRef.current.p2 = false;
    pointerRef.current.id = null;
    pointerRef.current.charging = false;
    pointerRef.current.mx = 0;
    pointerRef.current.mz = 0;
  }, []);

  const syncHudIfChanged = useCallback((s: SimState) => {
    const slot = localSlotRef.current;
    const me = slot === 'p1' ? s.p1 : s.p2;
    const next: HudSnapshot = {
      p1Hp: s.p1.hp,
      p1MaxHp: s.p1.maxHp,
      p1Score: s.p1.score,
      p1Combo: s.p1.combo,
      p2Hp: s.p2.hp,
      p2MaxHp: s.p2.maxHp,
      p2Score: s.p2.score,
      p2Grudge: Math.round(s.p2.grudge),
      p2Telegraph: s.p2.aiTelegraphTimer > 0,
      trickCd: Math.ceil(me.trickCooldown * 10) / 10,
      tauntCd: Math.ceil(me.tauntCooldown * 10) / 10,
    };
    const prev = hudRef.current;
    if (
      prev.p1Hp !== next.p1Hp ||
      prev.p1Score !== next.p1Score ||
      prev.p1Combo !== next.p1Combo ||
      prev.p2Hp !== next.p2Hp ||
      prev.p2Score !== next.p2Score ||
      prev.p2Grudge !== next.p2Grudge ||
      prev.p2Telegraph !== next.p2Telegraph ||
      prev.trickCd !== next.trickCd ||
      prev.tauntCd !== next.tauntCd ||
      prev.p1MaxHp !== next.p1MaxHp
    ) {
      hudRef.current = next;
      setHud(next);
    }
  }, []);

  const finishMatch = useCallback((s: SimState) => {
    let isNewBest = false;
    if (s.mode === 'SOLO') {
      const prev = statsRef.current;
      isNewBest = s.p1.score > prev.bestScore && s.p1.score > 0;
      const updated: SavedStats = {
        ...prev,
        bestScore: Math.max(prev.bestScore, s.p1.score),
        bestCombo: Math.max(prev.bestCombo, s.p1.maxCombo),
        totalPranks: prev.totalPranks + s.p1.pranksLanded,
      };
      statsRef.current = updated;
      setStats(updated);
      saveStats(updated);
    }
    setSummary({
      mode: s.mode,
      sceneId: s.sceneId,
      winner: s.winner,
      localSlot: localSlotRef.current,
      p1Score: s.p1.score,
      p1MaxCombo: s.p1.maxCombo,
      p1Pranks: s.p1.pranksLanded,
      p1Traps: s.p1.trapsCaused,
      p1Sneaks: s.p1.sneakCrits,
      p2Score: s.p2.score,
      p2Pranks: s.p2.pranksLanded,
      p2Traps: s.p2.trapsCaused,
      isNewBest,
    });
    setPhase('gameover');
  }, []);

  const startLocalGame = useCallback(
    (targetMode?: GameMode, targetScene?: SceneId) => {
      const m = targetMode ?? modeRef.current;
      const sc = targetScene ?? sceneRef.current;
      if (m === 'ONLINE_2P') return;
      audioRef.current?.unlock();
      clearInputs();
      localSlotRef.current = 'p1';
      simRef.current = createSimState(m, sc);
      rendererRef.current?.clearEffects();
      syncHudIfChanged(simRef.current);
      setSummary(null);
      setCountdown(0);
      setPhase('playing');
      (document.activeElement as HTMLElement | null)?.blur?.();
    },
    [clearInputs, syncHudIfChanged]
  );

  const toggleMute = useCallback(() => {
    const nextMuted = !statsRef.current.muted;
    audioRef.current?.setMuted(nextMuted);
    if (!nextMuted) audioRef.current?.unlock();
    const updated = { ...statsRef.current, muted: nextMuted };
    statsRef.current = updated;
    setStats(updated);
    saveStats(updated);
  }, []);

  const togglePause = useCallback(() => {
    if (modeRef.current === 'ONLINE_2P') return; // online matches cannot pause
    if (phaseRef.current === 'playing') {
      clearInputs();
      setPhase('paused');
    } else if (phaseRef.current === 'paused') {
      clearInputs();
      setPhase('playing');
    }
  }, [clearInputs]);

  const returnToTitle = useCallback(() => {
    clearInputs();
    if (modeRef.current === 'ONLINE_2P') {
      netRef.current?.leave();
      setRoomInfo(null);
    }
    setCountdown(0);
    setSummary(null);
    setNetError('');
    simRef.current = createSimState('SOLO', sceneRef.current);
    rendererRef.current?.clearEffects();
    setPhase('title');
  }, [clearInputs]);

  // Initialize Audio, WebSocket client, URL query params (?autostart=1 / ?room=XXXX)
  useEffect(() => {
    const audio = new SoundFX();
    audio.setMuted(statsRef.current.muted);
    audioRef.current = audio;

    const net = new OnlineClient({
      onOpen: () => setNetError(''),
      onClose: () => {
        if (phaseRef.current === 'playing' && modeRef.current === 'ONLINE_2P') {
          setNetError('連線已中斷，已返回大廳。');
          setPhase('title');
          setRoomInfo(null);
        }
      },
      onError: (msg) => setNetError(msg),
      onRoomState: (info) => {
        setRoomInfo(info);
        localSlotRef.current = info.slot;
        setSceneId(info.sceneId);
        sceneRef.current = info.sceneId;
        if (info.phase === 'playing') {
          setCountdown(0);
          setSummary(null);
          setPhase('playing');
        } else if (info.phase === 'lobby') {
          setCountdown(0);
          setPhase('title');
        }
      },
      onCountdown: (c, sc) => {
        setSceneId(sc);
        sceneRef.current = sc;
        setCountdown(c);
        simRef.current = createSimState('ONLINE_2P', sc);
        rendererRef.current?.clearEffects();
        setSummary(null);
      },
      onSnapshot: (snap) => {
        simRef.current = snap;
        if (snap.events.length > 0) {
          rendererRef.current?.ingestEvents(snap.events, snap.sceneId);
          const slot = localSlotRef.current;
          const combo = slot === 'p1' ? snap.p1.combo : snap.p2.combo;
          audioRef.current?.playEvents(snap.events, combo);
        }
        syncHudIfChanged(snap);
        if (snap.finished && phaseRef.current !== 'gameover') {
          finishMatch(snap);
        }
      },
      onPeerLeft: () => {
        setNetError('對手離開了房間，等待新對手加入或返回大廳。');
        setCountdown(0);
        setPhase('title');
      },
    });
    netRef.current = net;

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      setMode('ONLINE_2P');
      modeRef.current = 'ONLINE_2P';
      setJoinCode(roomParam.toUpperCase());
    } else if (params.get('autostart') === '1') {
      startLocalGame('SOLO', 'street');
    }

    return () => {
      net.leave();
    };
  }, [finishMatch, startLocalGame, syncHudIfChanged]);

  // Build PlayerInput from keyboard + touch/mouse gesture
  const buildLocalInputs = useCallback((): { p1: PlayerInput; p2: PlayerInput } => {
    const keys = keysRef.current;
    const p = pointerRef.current;
    const m = modeRef.current;

    const p1 = emptyInput();
    const p2 = emptyInput();

    if (m === 'LOCAL_2P') {
      // P1: WASD + Space charge/release + Q taunt + E trick
      if (keys.has('KeyA')) p1.mx -= 1;
      if (keys.has('KeyD')) p1.mx += 1;
      if (keys.has('KeyW')) p1.mz += 1;
      if (keys.has('KeyS')) p1.mz -= 1;
      p1.charging = kbChargeRef.current.p1;

      // P2: Arrows + Enter/ShiftRight charge/release + Comma taunt + Period trick
      if (keys.has('ArrowLeft')) p2.mx -= 1;
      if (keys.has('ArrowRight')) p2.mx += 1;
      if (keys.has('ArrowUp')) p2.mz += 1;
      if (keys.has('ArrowDown')) p2.mz -= 1;
      p2.charging = kbChargeRef.current.p2;
    } else {
      // SOLO or ONLINE_2P: unified WASD + Arrows + Mobile/Mouse Gesture!
      if (keys.has('KeyA') || keys.has('ArrowLeft')) p1.mx -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) p1.mx += 1;
      if (keys.has('KeyW') || keys.has('ArrowUp')) p1.mz += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) p1.mz -= 1;

      if (p.id !== null) {
        if (!p.charging) {
          p1.mx = Math.max(-1, Math.min(1, p1.mx + p.mx));
          p1.mz = Math.max(-1, Math.min(1, p1.mz + p.mz));
        }
        if (p.charging) p1.charging = true;
      }
      if (kbChargeRef.current.p1) p1.charging = true;
    }

    p1.dash = pendingDashRef.current.p1;
    p1.taunt = pendingTauntRef.current.p1;
    p1.trick = pendingTrickRef.current.p1;
    p2.dash = pendingDashRef.current.p2;
    p2.taunt = pendingTauntRef.current.p2;
    p2.trick = pendingTrickRef.current.p2;

    pendingDashRef.current.p1 = null;
    pendingTauntRef.current.p1 = false;
    pendingTrickRef.current.p1 = false;
    pendingDashRef.current.p2 = null;
    pendingTauntRef.current.p2 = false;
    pendingTrickRef.current.p2 = false;

    return { p1, p2 };
  }, []);

  // Main low-power Canvas RAF loop (auto-sleeps when tab hidden or paused!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new StreetRenderer(canvas);
    rendererRef.current = renderer;

    const handleResize = () => {
      renderer.resize(window.innerWidth, window.innerHeight);
    };
    handleResize();
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let lastTs = performance.now();
    let titleAcc = 0;
    let hidden = document.hidden;

    const tick = (now: number) => {
      if (hidden) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(tick);

      const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const curPhase = phaseRef.current;
      const curMode = modeRef.current;

      // Update pointer hold-to-charge detection
      const ptr = pointerRef.current;
      if (ptr.id !== null && !ptr.moved && !ptr.charging && curPhase === 'playing') {
        if (now - ptr.startTime >= HOLD_CHARGE_MS) {
          ptr.charging = true;
        }
      }

      if (curPhase === 'title') {
        // Low-power 24fps ambient preview in title screen to keep mobile cool!
        titleAcc += rawDt;
        if (titleAcc < 1 / 24) return;
        const stepDt = Math.min(0.05, titleAcc);
        titleAcc = 0;
        stepPreview(simRef.current, stepDt);
        renderer.render(simRef.current, stepDt, 'p1');
        return;
      }

      if (curPhase === 'paused' || curPhase === 'gameover') {
        // Draw static frame once without burning battery
        return;
      }

      // Active gameplay!
      const { p1, p2 } = buildLocalInputs();
      if (curMode === 'ONLINE_2P') {
        netRef.current?.sendInput(p1);
      } else {
        stepSim(simRef.current, rawDt, p1, p2);
        if (simRef.current.events.length > 0) {
          renderer.ingestEvents(simRef.current.events, simRef.current.sceneId);
          audioRef.current?.playEvents(simRef.current.events, simRef.current.p1.combo);
        }
        syncHudIfChanged(simRef.current);
        if (simRef.current.finished) {
          finishMatch(simRef.current);
        }
      }

      const gestureCue: GestureCue | undefined =
        ptr.id !== null
          ? {
              active: true,
              startX: ptr.startX,
              startY: ptr.startY,
              currX: ptr.currX,
              currY: ptr.currY,
              charging: ptr.charging,
            }
          : undefined;

      renderer.render(simRef.current, rawDt, localSlotRef.current, gestureCue);
    };

    const startLoop = () => {
      if (!rafId && !hidden) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const onVisibility = () => {
      hidden = document.hidden;
      if (hidden) {
        clearInputs();
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    startLoop();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [buildLocalInputs, clearInputs, finishMatch, syncHudIfChanged]);

  // Redraw one static frame when entering paused/gameover so canvas stays crisp
  useEffect(() => {
    if ((phase === 'paused' || phase === 'gameover') && rendererRef.current) {
      rendererRef.current.render(simRef.current, 0.016, localSlotRef.current);
    }
  }, [phase]);

  // Keyboard listeners on window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Don't hijack typing in room code input
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (phaseRef.current === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
        if (modeRef.current !== 'ONLINE_2P') {
          e.preventDefault();
          startLocalGame();
        }
        return;
      }

      if (e.code === 'KeyM') {
        toggleMute();
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (phaseRef.current === 'playing' || phaseRef.current === 'paused') {
          e.preventDefault();
          togglePause();
        }
        return;
      }

      if (phaseRef.current !== 'playing') return;

      if (
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'Space'
      ) {
        e.preventDefault();
      }

      keysRef.current.add(e.code);
      if (e.repeat) return;

      if (e.code === 'Space' || (modeRef.current !== 'LOCAL_2P' && e.code === 'ShiftLeft')) {
        kbChargeRef.current.p1 = true;
      } else if (modeRef.current === 'LOCAL_2P' && (e.code === 'Enter' || e.code === 'ShiftRight')) {
        kbChargeRef.current.p2 = true;
      } else if (e.code === 'KeyQ') {
        pendingTauntRef.current.p1 = true;
      } else if (e.code === 'KeyE') {
        pendingTrickRef.current.p1 = true;
      } else if (modeRef.current === 'LOCAL_2P' && e.code === 'Comma') {
        pendingTauntRef.current.p2 = true;
      } else if (modeRef.current === 'LOCAL_2P' && e.code === 'Period') {
        pendingTrickRef.current.p2 = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      if (phaseRef.current !== 'playing') return;

      if (e.code === 'Space' || (modeRef.current !== 'LOCAL_2P' && e.code === 'ShiftLeft')) {
        if (kbChargeRef.current.p1) {
          kbChargeRef.current.p1 = false;
          const keys = keysRef.current;
          let dx = 0;
          let dz = 0;
          if (keys.has('KeyA') || (modeRef.current !== 'LOCAL_2P' && keys.has('ArrowLeft'))) dx -= 1;
          if (keys.has('KeyD') || (modeRef.current !== 'LOCAL_2P' && keys.has('ArrowRight'))) dx += 1;
          if (keys.has('KeyW') || (modeRef.current !== 'LOCAL_2P' && keys.has('ArrowUp'))) dz += 1;
          if (keys.has('KeyS') || (modeRef.current !== 'LOCAL_2P' && keys.has('ArrowDown'))) dz -= 1;
          const myWalker = localSlotRef.current === 'p1' ? simRef.current.p1 : simRef.current.p2;
          pendingDashRef.current.p1 = {
            dirX: dx,
            dirZ: dz,
            power: Math.max(0.42, myWalker.charge),
          };
        }
      } else if (modeRef.current === 'LOCAL_2P' && (e.code === 'Enter' || e.code === 'ShiftRight')) {
        if (kbChargeRef.current.p2) {
          kbChargeRef.current.p2 = false;
          const keys = keysRef.current;
          let dx = 0;
          let dz = 0;
          if (keys.has('ArrowLeft')) dx -= 1;
          if (keys.has('ArrowRight')) dx += 1;
          if (keys.has('ArrowUp')) dz += 1;
          if (keys.has('ArrowDown')) dz -= 1;
          pendingDashRef.current.p2 = {
            dirX: dx,
            dirZ: dz,
            power: Math.max(0.42, simRef.current.p2.charge),
          };
        }
      }
    };

    const onBlur = () => clearInputs();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [clearInputs, startLocalGame, toggleMute, togglePause]);

  // Unified Pointer Gesture Handlers (Mobile 1-hand touch + Desktop mouse drag/hold-to-charge)
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== 'playing' || modeRef.current === 'LOCAL_2P') return;
    audioRef.current?.unlock();
    const ptr = pointerRef.current;
    if (ptr.id !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    ptr.id = e.pointerId;
    ptr.startX = e.clientX;
    ptr.startY = e.clientY;
    ptr.currX = e.clientX;
    ptr.currY = e.clientY;
    ptr.startTime = performance.now();
    ptr.moved = false;
    ptr.charging = false;
    ptr.mx = 0;
    ptr.mz = 0;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ptr = pointerRef.current;
    if (ptr.id !== e.pointerId) return;
    ptr.currX = e.clientX;
    ptr.currY = e.clientY;
    const dx = ptr.currX - ptr.startX;
    const dy = ptr.currY - ptr.startY;
    const dist = Math.hypot(dx, dy);

    if (dist > DRAG_DEADZONE) {
      ptr.moved = true;
      // If already charging, moving finger steers aim direction without cancelling charge until release!
      if (!ptr.charging) {
        const range = 52;
        ptr.mx = Math.max(-1, Math.min(1, dx / range));
        // Swiping up moves forward (+zOffset), swiping down backs up (-zOffset)
        ptr.mz = Math.max(-1, Math.min(1, -dy / range));
      }
    } else if (!ptr.charging) {
      ptr.mx = 0;
      ptr.mz = 0;
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ptr = pointerRef.current;
    if (ptr.id !== e.pointerId) return;
    const dx = ptr.currX - ptr.startX;
    const dy = ptr.currY - ptr.startY;
    const dist = Math.hypot(dx, dy);
    const heldMs = performance.now() - ptr.startTime;

    if (ptr.charging) {
      // Release stationary charge -> powerful shoulder bump in aimed swipe dir (or auto-aim at friend)
      const chargePower = Math.max(0.45, Math.min(1, (heldMs - HOLD_CHARGE_MS) / MAX_CHARGE_MS + 0.32));
      pendingDashRef.current.p1 = {
        dirX: dist > 18 ? dx / dist : 0,
        dirZ: dist > 18 ? -dy / dist : 0,
        power: chargePower,
      };
    } else if (dist > 34 && heldMs < 240) {
      // Quick flick swipe -> nimble dodge/light shove in swipe direction!
      pendingDashRef.current.p1 = {
        dirX: dx / dist,
        dirZ: -dy / dist,
        power: 0.44,
      };
    }

    ptr.id = null;
    ptr.charging = false;
    ptr.mx = 0;
    ptr.mz = 0;
  };

  const triggerTauntBtn = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.blur();
    audioRef.current?.unlock();
    pendingTauntRef.current.p1 = true;
  };

  const triggerTrickBtn = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.blur();
    audioRef.current?.unlock();
    pendingTrickRef.current.p1 = true;
  };

  const handleCopyInvite = () => {
    if (!roomInfo) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${roomInfo.code}`;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSceneSelect = (id: SceneId) => {
    setSceneId(id);
    if (phaseRef.current === 'title') {
      simRef.current = createSimState('SOLO', id);
    }
    if (mode === 'ONLINE_2P' && roomInfo && roomInfo.slot === 'p1') {
      netRef.current?.setScene(id);
    }
  };

  const currentScene = SCENES[sceneId];

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950">
      {/* Full-bleed Low-Power 2D Pseudo-3D Canvas */}
      <canvas
        ref={canvasRef}
        data-testid="game-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="block w-full h-full touch-none"
      />

      {/* ACTIVE GAMEPLAY HUD (Zero backdrop-blur over live canvas; pointer-events-none wrapper) */}
      {(phase === 'playing' || phase === 'paused') && (
        <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-3 sm:p-4">
          {/* Compact Top Bar <= 13% height */}
          <div className="flex items-start justify-between gap-2">
            {mode === 'SOLO' ? (
              <>
                <div className="flex flex-col">
                  <div className="flex items-baseline gap-2.5 hud-stroke">
                    <span className="font-num text-2xl sm:text-3xl font-bold tracking-tight text-amber-300">
                      {hud.p1Score}
                    </span>
                    {hud.p1Combo > 1 && (
                      <span className="font-num text-base sm:text-lg font-bold text-orange-400">
                        x{hud.p1Combo}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-100 hud-stroke">
                    <span>{currentScene.name}</span>
                    <span aria-hidden="true">·</span>
                    <span>怨氣 {hud.p2Grudge}%</span>
                  </div>
                  <div className="mt-1 h-1.5 w-28 sm:w-36 overflow-hidden rounded-full bg-slate-900/80 border border-slate-700">
                    <div
                      className={`h-full transition-transform duration-100 origin-left ${
                        hud.p2Telegraph || hud.p2Grudge >= 90 ? 'bg-red-500' : 'bg-amber-400'
                      }`}
                      style={{ transform: `scaleX(${hud.p2Grudge / 100})` }}
                    />
                  </div>
                </div>

                {/* Right: Hearts + Mute + Pause */}
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 mr-1" aria-label={`剩餘體力 ${hud.p1Hp}`}>
                    {Array.from({ length: hud.p1MaxHp }).map((_, idx) => (
                      <Heart
                        key={idx}
                        className={`w-5 h-5 ${
                          idx < hud.p1Hp ? 'fill-rose-500 text-slate-950' : 'fill-slate-800 text-slate-500'
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={stats.muted ? '開啟音效' : '靜音'}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      toggleMute();
                    }}
                    className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900/85 border border-slate-700 text-white active:scale-95"
                  >
                    {stats.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="暫停遊戲"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      togglePause();
                    }}
                    className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900/85 border border-slate-700 text-white active:scale-95"
                  >
                    <Pause className="w-5 h-5" />
                  </button>
                </div>
              </>
            ) : (
              /* 2P Competitive HUD (Local 2P & Online 2P) */
              <div className="flex w-full items-start justify-between gap-2">
                <div className="flex flex-col hud-stroke">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                    <span>P1{mode === 'ONLINE_2P' && localSlotRef.current === 'p1' ? ' (你)' : ''}</span>
                    <span className="font-num text-sm text-white">{hud.p1Score}</span>
                  </div>
                  <div className="flex items-center gap-0.5 mt-0.5">
                    {Array.from({ length: hud.p1MaxHp }).map((_, i) => (
                      <Heart
                        key={i}
                        className={`w-4 h-4 ${
                          i < hud.p1Hp ? 'fill-amber-400 text-slate-950' : 'fill-slate-800 text-slate-600'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex flex-col items-center hud-stroke">
                  <span className="text-xs font-bold text-slate-100">{currentScene.name}</span>
                  {roomInfo && (
                    <span className="font-num text-[11px] text-slate-300">房號 {roomInfo.code}</span>
                  )}
                </div>

                <div className="flex items-start gap-2">
                  <div className="flex flex-col items-end hud-stroke">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-sky-300">
                      <span className="font-num text-sm text-white">{hud.p2Score}</span>
                      <span>P2{mode === 'ONLINE_2P' && localSlotRef.current === 'p2' ? ' (你)' : ''}</span>
                    </div>
                    <div className="flex items-center gap-0.5 mt-0.5">
                      {Array.from({ length: hud.p2MaxHp }).map((_, i) => (
                        <Heart
                          key={i}
                          className={`w-4 h-4 ${
                            i < hud.p2Hp ? 'fill-sky-400 text-slate-950' : 'fill-slate-800 text-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={stats.muted ? '開啟音效' : '靜音'}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      toggleMute();
                    }}
                    className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900/85 border border-slate-700 text-white active:scale-95"
                  >
                    {stats.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  {mode === 'LOCAL_2P' && (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label="暫停遊戲"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        togglePause();
                      }}
                      className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900/85 border border-slate-700 text-white active:scale-95"
                    >
                      <Pause className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom-Right Thumb Actions: Trash Talk (嘴砲) + Elementary-School Trick (騙招) */}
          {phase === 'playing' && (
            <div className="flex items-end justify-between gap-2 pb-1">
              <div className="hidden sm:block text-xs text-slate-200 hud-stroke">
                {mode === 'LOCAL_2P'
                  ? 'P1: WASD移動 · Space蓄力撞 · Q嘴砲 · E騙招　｜　P2: 方向鍵 · Enter蓄力撞 · ,嘴砲 · .騙招'
                  : '拖曳/WASD 前後左右走位 · 長按不動蓄力再滑開猛撞 · Q嘴砲 · E騙招'}
              </div>
              <div className="sm:hidden text-[11px] text-slate-100 hud-stroke">
                滑動閃躲・長按不動蓄力撞人
              </div>

              {mode !== 'LOCAL_2P' && (
                <div className="pointer-events-auto flex items-center gap-2">
                  <button
                    type="button"
                    tabIndex={-1}
                    disabled={hud.tauntCd > 0}
                    onClick={triggerTauntBtn}
                    className={`flex h-12 min-w-[68px] items-center justify-center gap-1.5 rounded-2xl border-2 px-3 text-sm font-bold transition-transform active:scale-95 ${
                      hud.tauntCd > 0
                        ? 'border-slate-700 bg-slate-900/75 text-slate-400'
                        : 'border-slate-950 bg-white text-slate-950'
                    }`}
                  >
                    <MessageSquare className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">
                      {hud.tauntCd > 0 ? `${hud.tauntCd.toFixed(0)}s` : '嘴砲'}
                    </span>
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    disabled={hud.trickCd > 0}
                    onClick={triggerTrickBtn}
                    className={`flex h-12 min-w-[80px] items-center justify-center gap-1.5 rounded-2xl border-2 px-3 text-sm font-bold transition-transform active:scale-95 ${
                      hud.trickCd > 0
                        ? 'border-slate-700 bg-slate-900/75 text-slate-400'
                        : 'border-slate-950 bg-amber-400 text-slate-950'
                    }`}
                  >
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">
                      {hud.trickCd > 0 ? `${hud.trickCd.toFixed(1)}s` : '騙招'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ONLINE COUNTDOWN BANNER */}
      {countdown > 0 && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/60">
          <div className="text-center">
            <p className="text-sm font-bold text-amber-300">{currentScene.name}・準備開擠！</p>
            <div className="font-num mt-2 text-7xl font-black text-white hud-stroke">{countdown}</div>
          </div>
        </div>
      )}

      {/* TITLE & LOBBY OVERLAY (No backdrop-blur over live canvas; fits cleanly on 390px mobile & 1440px desktop) */}
      {phase === 'title' && countdown === 0 && (
        <div className="fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-6 overflow-y-auto bg-gradient-to-b from-slate-950/70 via-slate-950/35 to-slate-950/85">
          {/* Top Row: Inline SVG Taiwanese Street Sign Title Emblem + Mute */}
          <div className="flex items-start justify-between gap-3 max-w-4xl w-full mx-auto">
            <div className="flex flex-col">
              <svg
                viewBox="0 0 320 74"
                className="w-60 sm:w-72 h-auto"
                role="img"
                aria-label="放學擠起來"
              >
                <rect x="3" y="4" width="314" height="64" rx="12" fill="#0F172A" />
                <rect x="6" y="7" width="308" height="58" rx="10" fill="#15803D" stroke="#FFFFFF" strokeWidth="3.5" />
                <rect x="14" y="13" width="12" height="46" rx="3" fill="#FACC15" />
                <text
                  x="170"
                  y="46"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontFamily="Noto Sans TC, sans-serif"
                  fontWeight="900"
                  fontSize="34"
                  letterSpacing="4"
                >
                  放學擠起來
                </text>
              </svg>
              <div className="mt-1.5 flex items-center gap-2 text-xs sm:text-sm text-slate-200 hud-stroke">
                <span>把損友擠撞電線桿、草叢、稻田與大水溝</span>
                {stats.bestScore > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-num text-amber-300 font-bold">最高 {stats.bestScore}</span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              aria-label={stats.muted ? '開啟音效' : '靜音'}
              onClick={toggleMute}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900/90 border border-slate-700 text-white active:scale-95"
            >
              {stats.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>
          </div>

          {/* Bottom Focused Control Deck (Thumb-Zone Friendly on Mobile, Compact on Desktop) */}
          <div className="max-w-3xl w-full mx-auto flex flex-col gap-3">
            {/* Mode Switcher (3 modes) */}
            <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-950/90 p-1.5 border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMode('SOLO');
                  setNetError('');
                  if (roomInfo) {
                    netRef.current?.leave();
                    setRoomInfo(null);
                  }
                }}
                className={`flex h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-bold whitespace-nowrap transition-colors ${
                  mode === 'SOLO' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                <span>單人解壓</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('ONLINE_2P');
                  setNetError('');
                }}
                className={`flex h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-bold whitespace-nowrap transition-colors ${
                  mode === 'ONLINE_2P' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Wifi className="w-4 h-4 shrink-0" />
                <span>線上連線</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('LOCAL_2P');
                  setNetError('');
                  if (roomInfo) {
                    netRef.current?.leave();
                    setRoomInfo(null);
                  }
                }}
                className={`flex h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-bold whitespace-nowrap transition-colors ${
                  mode === 'LOCAL_2P' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>同機雙人</span>
              </button>
            </div>

            {/* 5 Taiwan Scenes Selector */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {SCENE_LIST.map((sc, idx) => {
                const active = sceneId === sc.id;
                const lockedByPeer = mode === 'ONLINE_2P' && roomInfo !== null && roomInfo.slot !== 'p1';
                return (
                  <button
                    key={sc.id}
                    type="button"
                    disabled={lockedByPeer}
                    onClick={() => handleSceneSelect(sc.id)}
                    className={`flex flex-col items-start justify-center rounded-xl border px-3 py-2 text-left min-h-[50px] transition-colors ${
                      idx === SCENE_LIST.length - 1 ? 'col-span-2 sm:col-span-1' : ''
                    } ${
                      active
                        ? 'border-amber-400 bg-slate-900 text-white'
                        : 'border-slate-800 bg-slate-950/85 text-slate-300 hover:border-slate-600'
                    } ${lockedByPeer ? 'opacity-60' : ''}`}
                  >
                    <span className="text-xs sm:text-sm font-bold leading-tight whitespace-nowrap">
                      {sc.name}
                    </span>
                    <span className="text-[11px] text-slate-400 leading-tight mt-0.5 truncate w-full">
                      {sc.shortTag}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Online Room Panel OR Direct Start CTA */}
            {mode === 'ONLINE_2P' ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-950/92 p-3.5 flex flex-col gap-2.5">
                {roomInfo ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <div className="text-xs text-slate-400">
                        {roomInfo.peerCount < 2 ? '等待損友加入中…（兩人到齊自動開擠）' : '兩人已到齊！'}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="font-num text-2xl font-bold tracking-widest text-amber-300">
                          {roomInfo.code}
                        </span>
                        <span className="text-xs text-slate-400">
                          你是 {roomInfo.slot.toUpperCase()} · {currentScene.name}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyInvite}
                        className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 active:scale-95 whitespace-nowrap"
                      >
                        {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        <span>{copied ? '已複製邀請連結' : '複製邀請連結'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          netRef.current?.leave();
                          setRoomInfo(null);
                        }}
                        className="h-11 rounded-xl border border-slate-700 px-3 text-sm font-bold text-slate-300 hover:text-white whitespace-nowrap"
                      >
                        離開房間
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        audioRef.current?.unlock();
                        setNetError('');
                        netRef.current?.createRoom(sceneId);
                      }}
                      className="flex h-12 sm:w-44 shrink-0 items-center justify-center rounded-xl bg-amber-400 px-4 text-base font-black text-slate-950 active:scale-95 whitespace-nowrap"
                    >
                      建立房間
                    </button>
                    <form
                      className="flex flex-1 gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        audioRef.current?.unlock();
                        setNetError('');
                        netRef.current?.joinRoom(joinCode);
                      }}
                    >
                      <label htmlFor="room-code-input" className="sr-only">
                        輸入 4 碼房間代碼
                      </label>
                      <input
                        id="room-code-input"
                        type="text"
                        maxLength={4}
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                        placeholder="輸入 4 碼房號"
                        className="font-num h-12 flex-1 min-w-0 rounded-xl border border-slate-700 bg-slate-900 px-3 text-center text-base font-bold tracking-widest text-white placeholder:text-slate-500 uppercase focus:border-amber-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="h-12 shrink-0 rounded-xl border border-slate-600 bg-slate-800 px-5 text-sm font-bold text-white hover:bg-slate-700 active:scale-95 whitespace-nowrap"
                      >
                        加入互擠
                      </button>
                    </form>
                  </div>
                )}
                {netError && <p className="text-xs font-medium text-rose-400">{netError}</p>}
              </div>
            ) : (
              <button
                type="button"
                data-start="true"
                onClick={() => startLocalGame()}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-slate-950 bg-amber-400 text-lg font-black text-slate-950 transition-transform active:scale-[0.98]"
              >
                <Play className="w-5 h-5 fill-slate-950" />
                <span>{mode === 'SOLO' ? '開始放學互擠' : '開始同機雙人對戰'}</span>
              </button>
            )}

            {/* Flat borderless single-line control hint */}
            <p className="text-center text-xs text-slate-300 hud-stroke truncate">
              {mode === 'LOCAL_2P'
                ? 'P1：WASD + Space撞 + Q/E　·　P2：方向鍵 + Enter撞 + ,/.'
                : '滑動前後左右閃躲 · 長按不動蓄力猛撞 · 嘴砲與飛碟騙招'}
            </p>
          </div>
        </div>
      )}

      {/* PAUSE MODAL */}
      {phase === 'paused' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-xs rounded-2xl border border-slate-700 bg-slate-900 p-5 text-center">
            <h2 className="text-xl font-black text-white">先喘口氣</h2>
            <p className="mt-1 text-xs text-slate-400">{currentScene.name}</p>
            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={togglePause}
                className="h-12 w-full rounded-xl bg-amber-400 text-sm font-black text-slate-950 active:scale-95"
              >
                繼續走路
              </button>
              <button
                type="button"
                onClick={() => startLocalGame()}
                className="h-11 w-full rounded-xl border border-slate-700 bg-slate-800 text-sm font-bold text-white active:scale-95"
              >
                重新開始
              </button>
              <button
                type="button"
                onClick={returnToTitle}
                className="h-11 w-full rounded-xl text-sm font-bold text-slate-300 hover:text-white"
              >
                返回選單換場景
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER / MATCH RESULT MODAL */}
      {phase === 'gameover' && summary && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/80 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5">
            {summary.mode === 'SOLO' ? (
              <>
                <div className="text-center">
                  <p className="text-xs font-bold text-amber-400">
                    {summary.isNewBest ? '新紀錄達成！' : SCENES[summary.sceneId].name}
                  </p>
                  <h2 className="mt-1 text-2xl font-black text-white">放學走完了！</h2>
                  <div className="font-num mt-2 text-4xl font-black text-amber-300">
                    {summary.p1Score}
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 border-y border-slate-800 py-3 text-center">
                  <div>
                    <div className="text-[11px] text-slate-400">最高連擊</div>
                    <div className="font-num text-lg font-bold text-white">x{summary.p1MaxCombo}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">害撞／掉陷阱</div>
                    <div className="font-num text-lg font-bold text-white">
                      {summary.p1Pranks} / {summary.p1Traps}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">騙招偷襲</div>
                    <div className="font-num text-lg font-bold text-amber-300">{summary.p1Sneaks}</div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="text-center">
                  <p className="text-xs font-bold text-slate-400">{SCENES[summary.sceneId].name}</p>
                  <h2 className="mt-1 text-2xl font-black text-amber-300">
                    {summary.winner === 'p1' ? 'P1 獲勝！最強損友' : 'P2 獲勝！最強損友'}
                  </h2>
                  {summary.mode === 'ONLINE_2P' && (
                    <p className="mt-1 text-xs font-bold text-slate-300">
                      {summary.winner === summary.localSlot ? '你把朋友害超慘，大獲全勝！' : '慘被損友陰了，快討回來！'}
                    </p>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 border-y border-slate-800 py-3 text-center">
                  <div>
                    <div className="text-xs font-bold text-amber-300">P1 戰績</div>
                    <div className="font-num text-2xl font-black text-white">{summary.p1Score}</div>
                    <div className="text-[11px] text-slate-400">
                      害人 {summary.p1Pranks} 次 · 擠進陷阱 {summary.p1Traps}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-bold text-sky-300">P2 戰績</div>
                    <div className="font-num text-2xl font-black text-white">{summary.p2Score}</div>
                    <div className="text-[11px] text-slate-400">
                      害人 {summary.p2Pranks} 次 · 擠進陷阱 {summary.p2Traps}
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="mt-4 flex flex-col gap-2">
              {summary.mode === 'ONLINE_2P' ? (
                <button
                  type="button"
                  data-start="true"
                  onClick={() => netRef.current?.rematch(sceneId)}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-black text-slate-950 active:scale-95"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>再擠一局</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-start="true"
                  onClick={() => startLocalGame()}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-black text-slate-950 active:scale-95"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>再擠一局</span>
                </button>
              )}
              <button
                type="button"
                onClick={returnToTitle}
                className="h-11 w-full rounded-xl border border-slate-700 text-sm font-bold text-slate-300 hover:text-white"
              >
                返回主選單換場景
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
