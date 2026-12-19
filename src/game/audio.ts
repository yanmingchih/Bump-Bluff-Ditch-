import { OBSTACLE_SPECS, type ObstacleKind, type TrapKind } from './scenes';
import type { SimEvent } from './sim';

/**
 * Ultra-light procedural Web Audio synthesizer.
 * Zero external audio assets, lazy AudioContext creation, instant mute support.
 */
export class SoundFX {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(m: boolean): void {
    this.muted = m;
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.muted) return;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private tone(
    freq: number,
    endFreq: number,
    dur: number,
    type: OscillatorType = 'triangle',
    vol = 0.14,
    delay = 0
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + dur);
    }
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  private noise(dur: number, vol = 0.12, highpass = 700): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const rate = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * dur));
    const buf = this.ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = highpass;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }

  private playObstacle(kind: ObstacleKind): void {
    const sfx = OBSTACLE_SPECS[kind].sfx;
    if (sfx === 'metal') {
      // Classic Taiwan utility pole metallic BONK!
      this.tone(420, 190, 0.24, 'square', 0.14);
      this.tone(680, 520, 0.28, 'triangle', 0.12, 0.02);
    } else if (sfx === 'scooter') {
      this.tone(920, 920, 0.07, 'square', 0.1);
      this.tone(1180, 1180, 0.07, 'square', 0.1, 0.09);
      this.noise(0.12, 0.1, 1200);
    } else if (sfx === 'pot') {
      this.noise(0.16, 0.16, 1800);
      this.tone(320, 120, 0.12, 'triangle', 0.12);
    } else if (sfx === 'mrt') {
      this.tone(1320, 1320, 0.08, 'sine', 0.14);
      this.tone(880, 880, 0.1, 'sine', 0.12, 0.09);
    } else {
      this.tone(170, 58, 0.18, 'sawtooth', 0.15);
    }
  }

  private playTrap(trap: TrapKind): void {
    if (trap === 'bush') {
      this.noise(0.26, 0.18, 2200);
      this.tone(240, 140, 0.14, 'triangle', 0.1);
    } else if (trap === 'paddy' || trap === 'ditch') {
      this.noise(0.28, 0.18, 650);
      this.tone(260, 85, 0.24, 'sine', 0.18);
      this.tone(480, 740, 0.1, 'sine', 0.09, 0.06);
    } else {
      this.tone(190, 90, 0.14, 'square', 0.12);
    }
  }

  playEvents(events: readonly SimEvent[], combo = 1): void {
    if (this.muted) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'dash':
          this.tone(220 + ev.power * 180, 460 + ev.power * 220, 0.09, 'triangle', 0.09);
          break;
        case 'bump':
          this.tone(ev.sneakCrit ? 340 : 210, 95, 0.15, 'sawtooth', ev.sneakCrit ? 0.18 : 0.13);
          if (ev.sneakCrit) {
            this.tone(587, 880, 0.16, 'triangle', 0.14, 0.05);
          }
          break;
        case 'clash':
          this.tone(520, 260, 0.16, 'square', 0.14);
          this.tone(780, 390, 0.12, 'triangle', 0.1, 0.02);
          break;
        case 'hit_obstacle':
          this.playObstacle(ev.kind);
          if (ev.points > 0) {
            const pitch = Math.min(1040, 440 + combo * 55);
            this.tone(pitch, pitch * 1.25, 0.11, 'sine', 0.1, 0.07);
          }
          break;
        case 'fell_trap':
          this.playTrap(ev.trap);
          if (ev.points > 0) {
            const pitch = Math.min(1100, 480 + combo * 60);
            this.tone(pitch, pitch * 1.3, 0.14, 'sine', 0.11, 0.08);
          }
          break;
        case 'taunt':
          this.tone(520, 680, 0.07, 'sine', 0.08);
          break;
        case 'trick':
          // Goofy UFO warble!
          this.tone(540, 880, 0.12, 'sine', 0.11);
          this.tone(880, 520, 0.12, 'sine', 0.11, 0.11);
          break;
        case 'laugh':
          // Cheeky 4-syllable "哈-哈-哈-哈!" rhythmic chuckle
          this.tone(680, 480, 0.085, 'triangle', 0.14, 0.04);
          this.tone(640, 450, 0.085, 'triangle', 0.14, 0.15);
          this.tone(610, 420, 0.085, 'triangle', 0.13, 0.26);
          this.tone(570, 380, 0.11, 'triangle', 0.13, 0.37);
          break;
        case 'trick_counter':
          this.tone(660, 990, 0.12, 'triangle', 0.13);
          break;
        case 'charge_full':
          this.tone(740, 980, 0.08, 'sine', 0.09);
          break;
        case 'gameover':
          this.tone(440, 330, 0.18, 'triangle', 0.12);
          this.tone(330, 220, 0.28, 'triangle', 0.12, 0.18);
          break;
      }
    }
  }
}
