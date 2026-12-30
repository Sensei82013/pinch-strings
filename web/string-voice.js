// Runs on the browser's audio thread and makes the sound of plucked strings.
// Each string is a loop as long as one vibration: a wave goes round it, losing a
// little brightness and energy each time, as in a real string (the Karplus-Strong method).

const SIZE = 8192; // samples of loop memory, a power of two
const SOFTNESS = 0.3; // how fast the bright part of the sound dies; higher is more mellow
const RING = 3.5; // seconds a 330 Hz string takes to fade out; higher strings fade sooner
const MUTED = 0.12; // the same for a string touched by a finger, or removed
const GLIDE = 0.02; // seconds a string takes to follow a change in pitch
const EDGE = 0.08; // nearest to an end a string can be plucked, or it sounds too thin

class Voice {
  constructor() {
    this.memory = new Float32Array(SIZE);
    this.write = 0;
    this.period = 0; // samples per vibration
    this.old = 0; // the loop filter's last input
    this.muted = false;
    this.pluck = null;
    this.quiet = true;
  }

  tune(hz) {
    this.target = sampleRate / Math.min(Math.max(hz, 30), sampleRate / 8);
    if (this.quiet) this.period = this.target;
  }

  // at: where along the string, 0..1. strength: 0..1.
  hit(at, strength) {
    const place = Math.min(Math.max(Math.min(at, 1 - at), EDGE), 0.5);
    this.muted = false;
    this.quiet = false;
    this.pluck = {
      age: 0, length: Math.round(this.period), place,
      level: 0.35 * (0.25 + 0.75 * strength),
      // A harder pluck is brighter. This is the smoothing of a soft fingertip.
      smooth: 1 - Math.exp((-2 * Math.PI * (900 + 3600 * strength)) / sampleRate), a: 0, b: 0,
    };
  }

  // A string pulled to a point and let go pushes on its end in two flat steps, whose
  // widths are the two parts of the string. So plucking near an end sounds thinner.
  #excite() {
    const p = this.pluck;
    if (!p) return 0;
    const step = p.age < p.length ? (p.age < p.place * p.length ? 1 - p.place : -p.place) : 0;
    p.a += p.smooth * (step - p.a);
    p.b += p.smooth * (p.a - p.b);
    if (++p.age > p.length + 200) this.pluck = null;
    return p.b * p.level;
  }

  add(out) {
    const { memory } = this, mask = SIZE - 1;
    const follow = 1 - Math.exp(-1 / (GLIDE * sampleRate));
    const hz = sampleRate / this.target, w = (2 * Math.PI) / this.target;
    // The loop filter delays the wave a little, which would flatten the pitch if ignored.
    const lag = Math.atan2(SOFTNESS * Math.sin(w), 1 - SOFTNESS + SOFTNESS * Math.cos(w)) / w;
    const fade = this.muted ? MUTED : RING * Math.sqrt(330 / hz);
    const keep = 10 ** (-3 / (hz * fade));
    let peak = 0;
    for (let i = 0; i < out.length; i++) {
      this.period += follow * (this.target - this.period);
      const from = this.write - (this.period - lag), whole = Math.floor(from), f = from - whole;
      const a = memory[(whole - 1) & mask], b = memory[whole & mask], c = memory[(whole + 1) & mask], d = memory[(whole + 2) & mask];
      // Cubic interpolation between samples.
      const x = (-f * (f - 1) * (f - 2) * a) / 6 + ((f + 1) * (f - 1) * (f - 2) * b) / 2 - ((f + 1) * f * (f - 2) * c) / 2 + ((f + 1) * f * (f - 1) * d) / 6;
      const y = keep * ((1 - SOFTNESS) * x + SOFTNESS * this.old) + this.#excite();
      this.old = x;
      memory[this.write & mask] = y;
      this.write = (this.write + 1) & mask;
      out[i] += y;
      peak = Math.max(peak, Math.abs(y));
    }
    // Quiet for a whole vibration means silent.
    this.still = peak < 1e-5 && !this.pluck ? (this.still ?? 0) + out.length : 0;
    if (this.still > this.period) {
      memory.fill(0);
      this.old = 0;
      this.quiet = true;
    }
  }
}

registerProcessor("strings", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = new Map();
    this.port.onmessage = ({ data }) => this.#receive(data);
  }

  #receive({ type, id, hz, at, strength }) {
    let voice = this.voices.get(id);
    if (type === "pluck") {
      if (!voice) this.voices.set(id, (voice = new Voice()));
      voice.removed = false;
      voice.tune(hz);
      voice.hit(at, strength);
    } else if (voice) {
      if (type === "tune") voice.tune(hz);
      if (type === "mute" || type === "remove") voice.muted = true;
      if (type === "remove") voice.removed = true;
    }
  }

  process(inputs, [[out]]) {
    for (const [id, voice] of this.voices) {
      if (!voice.quiet) voice.add(out);
      else if (voice.removed) this.voices.delete(id);
    }
    return true;
  }
});
