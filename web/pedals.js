// Six guitar pedals in a row, built from the browser's own audio parts.
// Every knob goes from 0 to 1, and `show` turns that into something readable.

const between = (low, high) => (v) => low + (high - low) * v;
const across = (low, high) => (v) => low * (high / low) ** v; // even steps for the ear
const percent = (v) => `${Math.round(v * 100)}%`;
const hertz = (map) => (v) => `${map(v).toFixed(1)} Hz`;

const squeeze = between(-10, -45), dirt = across(1, 60), tone = across(700, 7000);
const chorusRate = across(0.2, 4), tremoloRate = across(1.5, 11);
const echoTime = across(0.08, 0.9), roomTime = across(0.4, 6);

export const PEDALS = [
  {
    id: "compressor", name: "Compressor", color: "#7aa7d9", about: "Evens out loud and soft plucks, and makes notes last longer",
    knobs: [{ id: "sustain", name: "Sustain", start: 0.5, show: percent }, { id: "level", name: "Level", start: 0.5, show: percent }],
    build(c) {
      const press = new DynamicsCompressorNode(c, { ratio: 8, attack: 0.008, release: 0.25, knee: 10 }), level = c.createGain();
      press.connect(level);
      return { input: press, output: level, set: { sustain: (v, to) => to(press.threshold, squeeze(v)), level: (v, to) => to(level.gain, 1.4 * v) } };
    },
  },
  {
    id: "overdrive", name: "Overdrive", color: "#79c27a", about: "Warm break-up when low, heavy fuzz when high",
    knobs: [{ id: "drive", name: "Drive", start: 0.45, show: percent }, { id: "tone", name: "Tone", start: 0.5, show: percent }, { id: "level", name: "Level", start: 0.5, show: percent }],
    build(c) {
      // Cutting lows before the clipping keeps chords from turning to mud.
      const tighten = new BiquadFilterNode(c, { type: "highpass", frequency: 120 }), drive = c.createGain();
      const clip = new WaveShaperNode(c, { oversample: "4x", curve: Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 4)) });
      const smooth = new BiquadFilterNode(c, { type: "lowpass" }), level = c.createGain();
      tighten.connect(drive).connect(clip).connect(smooth).connect(level);
      return { input: tighten, output: level, set: {
        drive: (v, to) => to(drive.gain, dirt(v) / 4), tone: (v, to) => to(smooth.frequency, tone(v)), level: (v, to) => to(level.gain, 0.5 * v),
      } };
    },
  },
  {
    id: "chorus", name: "Chorus", color: "#5cc4c9", about: "Sounds like several guitars playing together",
    knobs: [{ id: "rate", name: "Rate", start: 0.35, show: hertz(chorusRate) }, { id: "depth", name: "Depth", start: 0.5, show: percent }],
    build(c) {
      // Two copies drift in opposite directions, one in each ear.
      const input = c.createGain(), output = new ChannelMergerNode(c, { numberOfInputs: 2 });
      const wobble = new OscillatorNode(c), depths = [1, -1].map((sign) => {
        const depth = c.createGain(), delay = new DelayNode(c, { delayTime: 0.014, maxDelayTime: 0.05 }), dry = new GainNode(c, { gain: 0.65 }), wet = new GainNode(c, { gain: 0.65 });
        const ear = sign > 0 ? 0 : 1;
        wobble.connect(depth).connect(delay.delayTime);
        input.connect(delay).connect(wet).connect(output, 0, ear);
        input.connect(dry).connect(output, 0, ear);
        return { gain: depth.gain, sign };
      });
      wobble.start();
      return { input, output, set: {
        rate: (v, to) => to(wobble.frequency, chorusRate(v)), depth: (v, to) => depths.forEach(({ gain, sign }) => to(gain, sign * 0.006 * v)),
      } };
    },
  },
  {
    id: "tremolo", name: "Tremolo", color: "#d9a05b", about: "Pulses the volume up and down",
    knobs: [{ id: "speed", name: "Speed", start: 0.55, show: hertz(tremoloRate) }, { id: "depth", name: "Depth", start: 0.6, show: percent }],
    build(c) {
      const pulse = c.createGain(), wave = new OscillatorNode(c), depth = c.createGain();
      wave.connect(depth).connect(pulse.gain);
      wave.start();
      return { input: pulse, output: pulse, set: {
        speed: (v, to) => to(wave.frequency, tremoloRate(v)),
        depth: (v, to) => { to(depth.gain, v / 2); to(pulse.gain, 1 - v / 2); },
      } };
    },
  },
  {
    id: "delay", name: "Delay", color: "#e07a7a", about: "Repeats each note as an echo",
    knobs: [{ id: "time", name: "Time", start: 0.6, show: (v) => `${Math.round(echoTime(v) * 1000)} ms` }, { id: "repeats", name: "Repeats", start: 0.45, show: percent }, { id: "mix", name: "Mix", start: 0.45, show: percent }],
    build(c) {
      const input = c.createGain(), output = c.createGain(), echo = new DelayNode(c, { maxDelayTime: 1 });
      const darken = new BiquadFilterNode(c, { type: "lowpass", frequency: 2800, Q: 0 }), again = c.createGain(), mix = c.createGain();
      input.connect(output);
      input.connect(echo).connect(darken).connect(mix).connect(output);
      darken.connect(again).connect(echo);
      return { input, output, set: {
        time: (v, to) => to(echo.delayTime, echoTime(v)), repeats: (v, to) => to(again.gain, 0.85 * v), mix: (v, to) => to(mix.gain, v),
      } };
    },
  },
  {
    id: "reverb", name: "Reverb", color: "#a68fd6", about: "Puts the strings in a room, from small to cathedral",
    knobs: [{ id: "size", name: "Size", start: 0.5, show: (v) => `${roomTime(v).toFixed(1)} s` }, { id: "mix", name: "Mix", start: 0.35, show: percent }],
    build(c) {
      const input = c.createGain(), output = c.createGain(), dry = c.createGain(), wet = c.createGain(), room = new ConvolverNode(c);
      input.connect(dry).connect(output);
      input.connect(room).connect(wet).connect(output);
      let timer;
      const echoes = (seconds) => { // fading noise that gets duller, like sound bouncing round a room
        const buffer = c.createBuffer(2, Math.ceil(seconds * c.sampleRate), c.sampleRate);
        for (const ear of [0, 1]) {
          const data = buffer.getChannelData(ear);
          let soft = 0;
          for (let i = 0; i < data.length; i++) {
            const done = i / data.length;
            soft += (0.6 - 0.5 * done) * (Math.random() * 2 - 1 - soft);
            data[i] = soft * 10 ** (-3 * done);
          }
        }
        room.buffer = buffer;
      };
      return { input, output, set: {
        size: (v, to, first) => { // rebuilding the room is slow, so wait until the knob stops
          clearTimeout(timer);
          if (first) echoes(roomTime(v));
          else timer = setTimeout(() => echoes(roomTime(v)), 150);
        },
        mix: (v, to) => { to(dry.gain, 1 - v / 2); to(wet.gain, 1.5 * v); },
      } };
    },
  },
];

export class Pedalboard {
  constructor(context) {
    this.context = context;
    this.input = context.createGain();
    this.pedals = new Map();
    let last = this.input;
    for (const pedal of PEDALS) {
      // Off means the sound goes round the pedal instead of through it.
      const { input, output, set } = pedal.build(context);
      const past = context.createGain(), into = new GainNode(context, { gain: 0 }), next = context.createGain();
      last.connect(past).connect(next);
      last.connect(into).connect(input);
      output.connect(next);
      this.pedals.set(pedal.id, { past, into, set });
      for (const knob of pedal.knobs) set[knob.id](knob.start, (param, value) => (param.value = value), true);
      last = next;
    }
    this.output = last;
  }

  #to = (param, value) => param.setTargetAtTime(value, this.context.currentTime, 0.02);

  // Echoes already in a pedal ring out after it is switched off.
  toggle(id, on) {
    const { past, into } = this.pedals.get(id);
    this.#to(past.gain, on ? 0 : 1);
    this.#to(into.gain, on ? 1 : 0);
  }

  turn(id, knob, value) {
    this.pedals.get(id).set[knob](value, this.#to);
  }
}
