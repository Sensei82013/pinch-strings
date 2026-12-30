// Hand tracking and string rules. No camera or drawing code, so tests.html can
// drive this with made-up hands. Positions are 0..1 across the displayed frame.

export const RELEASE_GAP = 1.4; // fingers must open this much wider than the pinch threshold
const RELEASE_DELAY = 70; // ms the fingers must stay open before it counts as letting go
const LOST_GRACE = 400; // ms a hand may vanish (motion blur) before it is dropped
const REGRAB_TIME = 250; // ms in which re-pinching the same spot resumes the same string
const REGRAB_DISTANCE = 0.06;
const MATCH_DISTANCE = 0.5; // furthest a hand can jump between frames, in frame heights
const MIN_LENGTH = 0.03; // shorter strings are accidental pinches

// One Euro filter (Casiez, Roussel & Vogel, 2012): steady when slow, quick when fast.
export class OneEuro {
  constructor(minCutoff = 1.5, beta = 8, dCutoff = 1) {
    Object.assign(this, { minCutoff, beta, dCutoff, value: null, speed: 0, time: 0 });
  }
  next(x, t) {
    if (this.value === null) {
      this.value = x;
      this.time = t;
      return x;
    }
    const dt = Math.max((t - this.time) / 1000, 1e-3);
    this.time = t;
    const alpha = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    this.speed += alpha(this.dCutoff) * ((x - this.value) / dt - this.speed);
    this.value += alpha(this.minCutoff + this.beta * Math.abs(this.speed)) * (x - this.value);
    return this.value;
  }
}

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// Thumb-to-index gap relative to palm length, so it works at any camera distance.
export function pinchRatio(world) {
  return dist3(world[4], world[8]) / Math.max(dist3(world[0], world[9]), 1e-6);
}

export class HandTracker {
  constructor() {
    this.threshold = 0.3;
    this.tracks = [];
    this.nextId = 1;
  }

  // hands: [{ points: 21 display positions, world: 21 positions in metres }]
  update(hands, t, aspect) {
    // Pair hands with known tracks by distance. Left/right labels can flip.
    const pairs = [];
    for (const track of this.tracks) {
      for (const hand of hands) {
        const p = hand.points[9], q = track.points[9];
        const d = Math.hypot((p.x - q.x) * aspect, p.y - q.y);
        if (d < MATCH_DISTANCE) pairs.push({ track, hand, d });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const usedTracks = new Set(), usedHands = new Set();
    for (const { track, hand } of pairs) {
      if (usedTracks.has(track) || usedHands.has(hand)) continue;
      usedTracks.add(track);
      usedHands.add(hand);
      this.#move(track, hand, t);
    }
    this.tracks = this.tracks.filter((k) => t - k.seen <= LOST_GRACE);
    for (const hand of hands) {
      if (usedHands.has(hand)) continue;
      const track = { id: this.nextId++, pinching: false, openSince: null, fx: new OneEuro(), fy: new OneEuro() };
      this.tracks.push(track);
      this.#move(track, hand, t);
    }
    for (const track of this.tracks) track.visible = track.seen === t;
    return this.tracks;
  }

  #move(track, hand, t) {
    track.seen = t;
    track.points = hand.points;
    const ratio = (track.ratio = pinchRatio(hand.world));
    const thumb = hand.points[4], index = hand.points[8];
    const x = track.fx.next((thumb.x + index.x) / 2, t);
    const y = track.fy.next((thumb.y + index.y) / 2, t);

    const limit = this.threshold * (track.pinching ? RELEASE_GAP : 1);
    if (ratio < limit) {
      track.pinching = true;
      track.openSince = null;
    } else if (track.pinching) {
      track.openSince ??= t;
      if (t - track.openSince >= RELEASE_DELAY) track.pinching = false;
    }
    // Hold still while the fingers open, so the string sticks where it was let go.
    if (!track.pinching || track.openSince === null) Object.assign(track, { x, y });
  }
}

export class StringMaker {
  constructor() {
    this.strings = [];
    this.active = null;
    this.cancelled = false; // after undo or clear mid-pull, wait for a fresh pinch
  }

  // Both hands pinching starts a string. Each end sticks where its hand lets go.
  update(tracks, t, aspect, color) {
    if (this.active) {
      for (const end of this.active.ends) {
        const track = tracks.find((k) => k.id === end.trackId);
        if (end.held && !track?.pinching) {
          end.held = false;
          end.releasedAt = t;
        } else if (!end.held && track?.pinching && t - end.releasedAt < REGRAB_TIME &&
          Math.hypot((track.x - end.x) * aspect, track.y - end.y) < REGRAB_DISTANCE) {
          end.held = true;
        }
        if (end.held) Object.assign(end, { x: track.x, y: track.y });
      }
      if (!this.active.ends.some((e) => e.held)) this.#stick(aspect);
    }
    const pinchers = tracks.filter((k) => k.pinching);
    if (pinchers.length < 2) this.cancelled = false;
    if (pinchers.length === 2 && !this.cancelled && !this.active?.ends.every((e) => e.held)) {
      this.#stick(aspect);
      const [a, b] = pinchers;
      this.active = {
        color: color(),
        ends: pinchers.map((k) => ({ trackId: k.id, held: true, x: k.x, y: k.y })),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, vx: 0, vy: 0 },
      };
    }
  }

  #stick(aspect) {
    if (this.active && length(this.active, aspect) >= MIN_LENGTH) this.strings.push(this.active);
    this.active = null;
  }

  all() {
    return this.active ? [...this.strings, this.active] : this.strings;
  }

  undo() {
    if (this.active) this.#cancel();
    else this.strings.pop();
  }

  clear() {
    this.strings = [];
    if (this.active) this.#cancel();
  }

  #cancel() {
    this.active = null;
    this.cancelled = true;
  }

  // The middle hangs on a spring, so strings sag and wobble when they move.
  animate(seconds, aspect) {
    const dt = Math.min(seconds, 1 / 30);
    for (const s of this.all()) {
      const [a, b] = s.ends;
      const sag = length(s, aspect) * (a.held && b.held ? 0.02 : 0.08);
      const m = s.mid;
      m.vx += (((a.x + b.x) / 2 - m.x) * 300 - m.vx * 5) * dt;
      m.vy += (((a.y + b.y) / 2 + sag - m.y) * 300 - m.vy * 5) * dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
    }
  }
}

function length(s, aspect) {
  const [a, b] = s.ends;
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}
