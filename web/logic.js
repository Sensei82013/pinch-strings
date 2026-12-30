// Hand tracking and string rules. No camera or drawing code, so tests.html can
// drive this with made-up hands. Positions are 0..1 across the displayed frame.

const RELEASE_RISE = 0.15; // let go once the gap grows this much past the tightest point of the pinch,
const RELEASE_MAX = 1.3; // but never before the pinch threshold, or later than this multiple of it
const PINCH_DELAY = 50; // ms the fingers must stay closed before it counts as a pinch
const PLAYING_TIME = 1500; // ms after touching a string that a hand still counts as playing
const OPENING_TIME = 400; // ms after a release in which opening fingers may brush strings without playing
const PLAYING_DELAY = 350; // like PINCH_DELAY, for a playing hand: a plucking finger often brushes the thumb
const PLAYING_DRIFT = 0.12; // and how still thumb and index must stay relative to each other, in palms
const RELEASE_DELAY = 70; // ms the fingers must stay open before it counts as letting go
const LOST_GRACE = 400; // ms a hand may vanish (motion blur) before it is dropped
const MATCH_DISTANCE = 0.5; // furthest a hand can jump between frames, in frame heights

// Fingers, as chains of joints from base to tip. Limits come from recordings of real playing.
export const FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
// Blur makes fingers look folded or short, never the reverse, so those changes are believed slowly.
const FOLD_SPEED = 3.5, UNFOLD_SPEED = 17; // how fast a joint can bend, in radians per second
const SHRINK_SPEED = 0.5, GROW_SPEED = 4; // how fast a finger bone can seem to change length, in palms per second
const STRAIGHT = 0.8; // tip-to-base distance over bone length; above this a finger is out, not curled

// Strings. Lengths are in screen heights.
const MIN_LENGTH = 0.03; // shorter strings are accidental pinches
const GRAB_DISTANCE = 0.05; // pinching this close to a string's end picks that end up
const TOUCH_MARGIN = 0.012; // a finger must get this far past a string to touch it, so hovering does not rattle
const MIN_PLUCK = 0.01; // a string let go closer to straight than this makes no note
const SEGMENTS = 20;
const FINGER_FORCE = 30; // newtons a finger can pull with before the string slips off it
const MAX_BEND = 0.25; // furthest a finger can pull a string sideways, relative to its length
const FASTEST = 14; // Hz. Real vibration is too fast to see, so it is shown slowed to below this
const FADE = 2.5; // higher stops vibration sooner
const SMOOTHING = 60; // higher removes sharp kinks sooner

// The strings are a real one: the clear nylon high E string of a classical guitar.
const HEIGHT = 0.648; // metres the screen height stands for. A string this long is a guitar's open string
const DIAMETER = 0.711e-3; // metres (0.028 inch, D'Addario EJ45)
const DENSITY = 1070; // kg/m3, thin nylon harp strings (Lynch-Aird & Woodhouse, Materials 2017, 10, 497)
const POISSON = 0.39; // sideways thinning per stretch (Goodfellow, nylon 6/66 monofilament)
// Nylon stiffens as it is pulled. The same paper measured its Young's modulus, in Pa, as
// 32.0e9 + 35.3 * stress - 0.0269e9 * density.
const MODULUS = 32.0e9 - 0.0269e9 * DENSITY; // when slack: 3.2 GPa, rising to 10 GPa in tune
const STIFFENING = 35.3;
const OPEN_STRAIN = 0.0324; // stretch that tunes a 0.648 m string to about E4, 330 Hz
const STRAIN_GROWTH = 0.25; // how much tighter longer strings are; must stay low enough that they still sound lower

// Wipes, measured on a tiny grey copy of the picture.
export const WIPE_WIDTH = 64, WIPE_HEIGHT = 36;
const WIPE_INTERVAL = 60; // ms between compared pictures
const WIPE_TIME = 900; // ms a wipe may take
const WIPE_TRAVEL = 0.33; // share of the screen width the movement must cross
const WIPE_AREA = 0.2; // share of the picture that must be moving at the wipe's peak
const WIPE_MIN_AREA = 0.05; // smaller movements are ignored
const WIPE_DROP = 0.15; // moving down more than this share of the height is a hand being lowered

const clamp = (x, low, high) => Math.min(Math.max(x, low), high);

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

// Reads one hand from its 21 on-screen points.
// gap: visible thumb-to-index distance relative to palm size. MediaPipe's 3D
//   distance is not used: its depth guess calls touching fingers wide open and
//   changes with the background.
// hidden: the hand is turned so its own fingers cover the thumb. MediaPipe still
//   guesses where the thumb is, often right on the index finger. Signs of this are
//   an index finger pointing away from the camera, or a thumb on the middle finger.
export function readHand(points, aspect) {
  const dist = (a, b) => Math.hypot((points[a].x - points[b].x) * aspect, points[a].y - points[b].y);
  // The largest of several palm measures, since tilting the hand shortens some of them.
  const palm = Math.max(dist(0, 5), dist(0, 9), dist(0, 17), dist(5, 17) * 1.6, 1e-6);
  const indexDepth = ((points[8].z - points[5].z) * aspect) / palm; // negative is towards the camera
  return { palm, gap: dist(4, 8) / palm, hidden: indexDepth > -0.15 || dist(4, 10) / palm < 0.15 };
}

// Follows one finger using all its joints. In blurred frames MediaPipe can fold a
// straight finger and unfold it a moment later. The base of the finger is trusted, and
// the rest is rebuilt from it with joints that only move in believable ways.
export class FingerModel {
  constructor() {
    this.time = -Infinity;
  }

  update(raw, wrist, palm, t, aspect) {
    const p = raw.map((q) => ({ x: q.x * aspect, y: q.y }));
    const angle = [0, 1, 2].map((i) => Math.atan2(p[i + 1].y - p[i].y, p[i + 1].x - p[i].x));
    const size = [0, 1, 2].map((i) => Math.hypot(p[i + 1].x - p[i].x, p[i + 1].y - p[i].y) / palm);
    const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a)); // into -180..180 degrees
    const bend = [turn(angle[1] - angle[0]), turn(angle[2] - angle[1])];
    const dt = (t - this.time) / 1000;
    if (dt > 0.3) {
      this.bend = bend;
      this.size = size;
    } else {
      this.bend = this.bend.map((old, i) => {
        const step = (Math.abs(bend[i]) > Math.abs(old) ? FOLD_SPEED : UNFOLD_SPEED) * dt;
        return turn(old + clamp(turn(bend[i] - old), -step, step));
      });
      this.size = this.size.map((old, i) => clamp(size[i], old - SHRINK_SPEED * dt, old + GROW_SPEED * dt));
    }
    this.time = t;
    const joints = [p[0]];
    let a = angle[0];
    for (let i = 0; i < 3; i++) {
      if (i) a += this.bend[i - 1];
      const from = joints[i], length = this.size[i] * palm;
      joints.push({ x: from.x + Math.cos(a) * length, y: from.y + Math.sin(a) * length });
    }
    const reach = Math.hypot(joints[3].x - p[0].x, joints[3].y - p[0].y) / palm;
    const total = this.size[0] + this.size[1] + this.size[2];
    // A folded finger can look straight from the front, but it points back against the palm.
    const out = (joints[3].x - p[0].x) * (p[0].x - wrist.x * aspect) + (joints[3].y - p[0].y) * (p[0].y - wrist.y);
    this.straight = reach > STRAIGHT * total && total > 0.3 && out > 0;
    this.joints = joints.map((q) => ({ x: q.x / aspect, y: q.y }));
    this.tip = this.joints[3];
  }
}

export class HandTracker {
  constructor() {
    this.threshold = 0.27;
    this.tracks = [];
    this.nextId = 1;
  }

  // hands: [{ points: 21 display positions }]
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
      this.#move(track, hand, t, aspect);
    }
    this.tracks = this.tracks.filter((k) => t - k.seen <= LOST_GRACE);
    for (const hand of hands) {
      if (usedHands.has(hand)) continue;
      const track = { id: this.nextId++, pinching: false, changeSince: null, playedAt: -Infinity, releasedAt: -Infinity, fingers: FINGERS.map(() => new FingerModel()), fx: new OneEuro(), fy: new OneEuro() };
      this.tracks.push(track);
      this.#move(track, hand, t, aspect);
    }
    for (const track of this.tracks) track.visible = track.seen === t;
    return this.tracks;
  }

  #move(track, hand, t, aspect) {
    track.seen = t;
    track.points = hand.points;
    const { palm, gap, hidden } = readHand(hand.points, aspect);
    track.hidden = hidden;
    track.gap = gap;
    track.fingers.forEach((f, i) => f.update(FINGERS[i].map((j) => hand.points[j]), hand.points[0], palm, t, aspect));
    const thumb = hand.points[4], index = hand.points[8];
    const x = track.fx.next((thumb.x + index.x) / 2, t);
    const y = track.fy.next((thumb.y + index.y) / 2, t);

    // A hidden thumb tells us nothing, so keep whatever state the hand was in.
    let limit = this.threshold;
    if (track.pinching) {
      if (!hidden) track.tightest = Math.min(track.tightest, gap);
      limit = Math.min(Math.max(limit, track.tightest + RELEASE_RISE), limit * RELEASE_MAX);
    }
    const closed = gap < limit;
    if (hidden || closed === track.pinching) {
      track.changeSince = null;
    } else {
      const apart = { x: ((index.x - thumb.x) * aspect) / palm, y: (index.y - thumb.y) / palm };
      const playing = closed && t - track.playedAt < PLAYING_TIME;
      const moved = track.changeSince !== null && Math.hypot(apart.x - track.apart.x, apart.y - track.apart.y) > PLAYING_DRIFT;
      if (track.changeSince === null || (playing && moved)) Object.assign(track, { changeSince: t, apart });
      if (t - track.changeSince >= (playing ? PLAYING_DELAY : closed ? PINCH_DELAY : RELEASE_DELAY)) {
        track.pinching = closed;
        if (!closed) track.releasedAt = t;
        track.tightest = gap;
        track.changeSince = null;
      }
    }
    // Hold still while the fingers open, so the string sticks where it was let go.
    if (!track.pinching || track.changeSince === null) Object.assign(track, { x, y });
  }
}

export class StringMaker {
  constructor() {
    this.flexibility = 1; // 1 is nylon, 2 is a material half as stiff
    this.strings = [];
    this.events = []; // what happened in the last frame, for the sound: touches and plucks
    this.wiped = []; // what the last clear removed, so undo can bring it back
    this.pinching = new Set(); // hands that were pinching in the last frame
  }

  // A string has two ends. `hand` is the id of the hand holding that end, or null when stuck.
  update(tracks, t, aspect, color) {
    this.events = [];
    const pinchers = tracks.filter((k) => k.pinching);
    for (const s of this.strings) {
      for (const end of s.ends) {
        const track = pinchers.find((k) => k.id === end.hand);
        if (track) Object.assign(end, { x: track.x, y: track.y });
        else end.hand = null;
      }
    }
    for (const track of pinchers) {
      if (this.pinching.has(track.id) || this.#holds(track)) continue;
      if (this.#grab(track, aspect)) continue;
      const other = pinchers.find((k) => k !== track);
      if (other) this.#start(track, other, color());
    }
    this.pinching = new Set(pinchers.map((k) => k.id));
    this.strings = this.strings.filter((s) => s.ends.some((e) => e.hand) || stringLength(s, aspect) >= MIN_LENGTH);
    this.#play(tracks, t, aspect);
  }

  #holds(track) {
    return this.strings.some((s) => s.ends.some((e) => e.hand === track.id));
  }

  #grab(track, aspect) {
    let best = null, nearest = GRAB_DISTANCE;
    for (const s of this.strings) {
      for (const end of s.ends) {
        const d = Math.hypot((end.x - track.x) * aspect, end.y - track.y);
        if (!end.hand && d <= nearest) [best, nearest] = [end, d];
      }
    }
    if (best) Object.assign(best, { hand: track.id, x: track.x, y: track.y });
    return best;
  }

  #start(a, b, color) {
    // A hand that was already holding a string leaves it stuck and starts the new one there.
    for (const s of this.strings) for (const e of s.ends) if (e.hand === a.id || e.hand === b.id) e.hand = null;
    const ends = [a, b].map((k) => ({ hand: k.id, x: k.x, y: k.y }));
    const nodes = Array.from({ length: SEGMENTS + 1 }, (_, i) => {
      const u = i / SEGMENTS;
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, vx: 0, vy: 0 };
    });
    this.strings.push({ color, ends, nodes, fingers: new Map(), near: new Map(), pluckedAt: -Infinity });
  }

  // Open fingers catch any string they cross, pull it along, then slip off. Several can
  // be on one string at once.
  #play(tracks, t, aspect) {
    const tips = new Map();
    for (const track of tracks) {
      if (!track.visible || track.pinching) continue;
      track.fingers.forEach((f, i) => {
        if (f.straight) tips.set(`${track.id}:${i}`, { x: f.tip.x, y: f.tip.y, t, track });
      });
    }
    for (const s of this.strings) {
      const [a, b] = s.ends;
      const dx = (b.x - a.x) * aspect, dy = b.y - a.y, len = Math.max(Math.hypot(dx, dy), 1e-6);
      // Where a point is relative to the straight string: along it (0..1) and off to one side.
      const place = (q) => {
        const x = (q.x - a.x) * aspect, y = q.y - a.y;
        return { along: (x * dx + y * dy) / len ** 2, off: (dx * y - dy * x) / len };
      };
      const pulled = (off, along) => {
        const pull = Math.abs(off), reach = fingerReach(len, along, this.flexibility);
        return { pull: Math.min(pull, reach), slipping: pull > reach, strength: Math.min(pull / reach, 1) };
      };
      // A string sounds the moment it leaves the finger.
      const pluck = (finger) => {
        if (finger.sounded || finger.opening || finger.pull < MIN_PLUCK) return;
        finger.sounded = true;
        s.pluckedAt = t;
        this.events.push({ type: "pluck", string: s, at: finger.node / SEGMENTS, strength: finger.strength });
      };

      for (const [key, finger] of s.fingers) {
        const tip = tips.get(key);
        const { along, off } = tip ? place(tip) : {};
        if (!tip || finger.slipping || off * finger.side <= 0 || along < 0 || along > 1) {
          s.fingers.delete(key);
          pluck(finger);
        } else {
          Object.assign(finger, pulled(off, finger.node / SEGMENTS));
          if (!finger.opening) tip.track.playedAt = t;
          if (finger.slipping) pluck(finger);
        }
      }
      // `near` holds the last clear position of each finger relative to this string.
      for (const [key, tip] of tips) {
        const from = s.near.get(key), to = place(tip);
        if (Math.abs(to.off) < TOUCH_MARGIN) {
          if (from) from.t = t;
          continue;
        }
        s.near.set(key, { ...to, t });
        if (!from || t - from.t > 200 || s.fingers.has(key) || from.off * to.off > 0) continue;
        const along = from.along + ((to.along - from.along) * from.off) / (from.off - to.off);
        if (along < 0.05 || along > 0.95) continue;
        const node = clamp(Math.round(along * SEGMENTS), 1, SEGMENTS - 1);
        // Fingers opening after a pinch brush the string they just left. That is not playing.
        const opening = t - tip.track.releasedAt <= OPENING_TIME;
        const finger = { side: Math.sign(to.off), node, opening, ...pulled(to.off, node / SEGMENTS) };
        s.fingers.set(key, finger);
        if (opening) continue;
        tip.track.playedAt = t;
        this.events.push({ type: "mute", string: s });
        if (finger.slipping) pluck(finger);
      }
      for (const [key, { t: seen }] of s.near) if (t - seen > 200) s.near.delete(key);
    }
  }

  undo() {
    if (this.strings.length) this.strings.pop();
    else [this.strings, this.wiped] = [this.wiped, []];
  }

  clear() {
    if (!this.strings.length) return;
    this.wiped = this.strings;
    for (const s of this.wiped) {
      s.fingers.clear();
      for (const end of s.ends) end.hand = null;
    }
    this.strings = [];
  }

  // Each string is a chain of points pulled straight by its neighbours, so it is
  // always taut. A higher-pitched string vibrates faster.
  animate(seconds, aspect) {
    const dt = Math.min(seconds, 1 / 20);
    for (const s of this.strings) {
      const { ends: [a, b], nodes } = s;
      const hz = pitch(stringLength(s, aspect), this.flexibility);
      const speed = (2 * SEGMENTS * FASTEST * hz) / (hz + 330); // slowed down, but never out of order
      const steps = Math.max(1, Math.ceil(dt * Math.max(480, speed * 1.5)));
      const h = dt / steps, keep = Math.exp(-FADE * h);
      const dx = (b.x - a.x) * aspect, dy = b.y - a.y, len = Math.max(Math.hypot(dx, dy), 1e-6);
      const holds = [...s.fingers.values()].map((f) => {
        const u = f.node / SEGMENTS, n = nodes[f.node];
        const base = { x: a.x + (b.x - a.x) * u, y: a.y + dy * u };
        const off = (q) => ((dx * (q.y - base.y) - dy * (q.x - base.x) * aspect) / len) * f.side;
        // Ease towards the finger, which only moves once per camera frame.
        f.at ??= off(n);
        f.at += (f.pull - f.at) * (1 - Math.exp(-40 * dt));
        const out = (f.side * f.at) / len;
        return { n, off, at: f.at, x: base.x - (dy * out) / aspect, y: base.y + dx * out };
      });
      Object.assign(nodes[0], { x: a.x, y: a.y });
      Object.assign(nodes[SEGMENTS], { x: b.x, y: b.y });
      for (let k = 0; k < steps; k++) {
        for (let i = 1; i < SEGMENTS; i++) {
          const n = nodes[i], p = nodes[i - 1], q = nodes[i + 1];
          n.ax = speed ** 2 * (p.x + q.x - 2 * n.x) + SMOOTHING * (p.vx + q.vx - 2 * n.vx);
          n.ay = speed ** 2 * (p.y + q.y - 2 * n.y) + SMOOTHING * (p.vy + q.vy - 2 * n.vy);
        }
        for (let i = 1; i < SEGMENTS; i++) {
          const n = nodes[i];
          n.vx = (n.vx + n.ax * h) * keep;
          n.vy = (n.vy + n.ay * h) * keep;
          n.x += n.vx * h;
          n.y += n.vy * h;
        }
        // A finger pushes the string but does not stick to it, so another finger can lift it off.
        for (const { n, off, at, x, y } of holds) if (off(n) < at) Object.assign(n, { x, y, vx: 0, vy: 0 });
      }
    }
  }
}

export function stringLength(s, aspect) {
  const [a, b] = s.ends;
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

// How far a string this long (in screen heights) is stretched: 0.03 is 3%.
// Ends let out more string as they are pulled apart, so the stretch only rises gently.
// Stretching one fixed piece instead would make a string sound higher as it gets longer.
const strain = (length) => OPEN_STRAIN * Math.max(length, MIN_LENGTH) ** STRAIN_GROWTH;

// Newtons in a string stretched this much. This is nylon's stress-strain curve (its modulus
// added up along the stretch) times the string's area, which thins as it stretches.
function pullOf(stretched, flexibility) {
  const stress = (MODULUS / STIFFENING) * Math.expm1(STIFFENING * stretched);
  const area = Math.PI * (DIAMETER / 2) ** 2 * (1 + stretched) ** (-2 * POISSON);
  return (stress * area) / flexibility;
}

export function tension(length, flexibility = 1) {
  return pullOf(strain(length), flexibility);
}

// Vibrations per second: sqrt(tension / mass per metre) / (2 * length). It depends only on
// length, so at any flexibility a shorter string is always higher than a longer one.
export function pitch(length, flexibility = 1) {
  const mass = (DENSITY * Math.PI * (DIAMETER / 2) ** 2) / (1 + strain(length));
  return Math.sqrt(tension(length, flexibility) / mass) / (2 * HEIGHT * Math.max(length, MIN_LENGTH));
}

// The nearest note to a frequency, such as "E4" for 330 Hz.
export function noteName(hz) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][midi % 12] + (Math.floor(midi / 12) - 1);
}

// How far a finger can pull a string sideways at a point along it (0..1) before it slips.
// Bending also stretches the string, so it fights back harder the further it goes.
export function fingerReach(length, along, flexibility = 1) {
  const force = (out) => { // `out` is relative to the string's length
    const left = Math.hypot(along, out), right = Math.hypot(1 - along, out);
    const stretched = (1 + strain(length)) * (left + right) - 1;
    return pullOf(stretched, flexibility) * (out / left + out / right);
  };
  let low = 0, high = MAX_BEND;
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2;
    if (force(mid) < FINGER_FORCE) low = mid;
    else high = mid;
  }
  return Math.max(low * length, MIN_PLUCK);
}

// Spots a hand wiping across the screen. A wiping hand is too blurred for hand
// tracking, so this looks for a large moving area that crosses the picture.
export class WipeDetector {
  constructor() {
    this.last = null;
    this.lastTime = -Infinity;
    this.moves = [];
  }

  wants(t) {
    return t - this.lastTime >= WIPE_INTERVAL;
  }

  // grey: WIPE_WIDTH x WIPE_HEIGHT brightness values, 0..255. Returns true on a wipe.
  update(grey, t) {
    const { last } = this;
    const stale = t - this.lastTime > 300;
    this.last = grey;
    this.lastTime = t;
    if (!last || stale) {
      this.moves = [];
      return false;
    }
    const change = Int16Array.from(grey, (v, i) => v - last[i]);
    const overall = Int16Array.from(change).sort()[change.length >> 1]; // camera brightness shifts
    let count = 0, sumX = 0, sumY = 0;
    for (let i = 0; i < change.length; i++) {
      if (Math.abs(change[i] - overall) <= 18) continue;
      count++;
      sumX += i % WIPE_WIDTH;
      sumY += Math.floor(i / WIPE_WIDTH);
    }
    this.moves = this.moves.filter((m) => t - m.t <= WIPE_TIME);
    const area = count / change.length;
    if (area < WIPE_MIN_AREA) return false;
    const x = sumX / count / (WIPE_WIDTH - 1), y = sumY / count / (WIPE_HEIGHT - 1);
    this.moves.push({ t, x, y, area });
    const from = this.moves.findIndex((m) => Math.abs(m.x - x) >= WIPE_TRAVEL);
    const sweep = this.moves.slice(from);
    if (from < 0 || sweep.length < 3 || y - sweep[0].y > WIPE_DROP || Math.max(...sweep.map((m) => m.area)) < WIPE_AREA) return false;
    this.moves = [];
    return true;
  }
}
