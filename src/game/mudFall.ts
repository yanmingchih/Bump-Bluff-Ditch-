// All beats use the authoritative fall timer so a paused game and both peers
// see the same dive, even when the browser skips a render frame.
export const MUD_DURATION = 1.78;
export const MUD_IMPACT = 0.5;
export const MUD_RELEASE = 1.13;

function ease(t: number, start: number, end: number) {
  const k = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return k*k*(3-2*k);
}

export function mudPose(remaining: number, side: number) {
  const t = MUD_DURATION - remaining;
  const dive = ease(t, 0.19, MUD_IMPACT);
  const flip = ease(t, MUD_RELEASE, 1.6);
  const stuck = dive * (1 - flip);
  const kick = Math.sin((t - MUD_IMPACT)*32) * stuck;
  const panic = Math.sin(t*37) * (1-dive);
  const jump = 4*flip*(1-flip);
  const land = Math.sin(Math.PI * ease(t, 1.59, MUD_DURATION));
  return {
    x: side * (0.86 + 0.32*dive - 0.72*flip),
    y: 0.31 + 0.19*Math.sin(Math.PI*dive) - 0.13*stuck + kick*0.023 + 0.48*jump - 0.074*land,
    roll: -side * (0.24*panic + Math.PI*(dive + flip) + kick*0.13 + 0.1*land),
    kick, panic, stuck, jump, land, t,
  };
}
