// The sound of the strings: plucked voices, a guitar body, the pedalboard and the volume.
import { Pedalboard } from "./pedals.js";

export class Sound {
  // Works with a live AudioContext, or an OfflineAudioContext in the tests.
  constructor(context) {
    this.context = context;
    this.ids = new Map(); // string -> { id, hz }
    this.nextId = 1;
    this.volume = context.createGain();
  }

  async load() {
    const { context } = this;
    await context.audioWorklet.addModule(new URL("./string-voice.js", import.meta.url));
    this.voices = new AudioWorkletNode(context, "strings", { numberOfInputs: 0, outputChannelCount: [1] });
    // A guitar's wooden body boosts two low bands and softens the top.
    const body = [["peaking", 105, 4], ["peaking", 210, 4], ["highshelf", 3500, -5]].map(([type, frequency, gain]) =>
      new BiquadFilterNode(context, { type, frequency, gain, Q: 1.5 }));
    this.board = new Pedalboard(context);
    // Catches peaks when many strings ring together.
    const limiter = new DynamicsCompressorNode(context, { threshold: -8, knee: 6, ratio: 20, attack: 0.002, release: 0.15 });
    const chain = [this.voices, ...body, this.board, limiter, this.volume];
    for (let i = 1; i < chain.length; i++) (chain[i - 1].output ?? chain[i - 1]).connect(chain[i].input ?? chain[i]);
    this.volume.connect(context.destination);
  }

  setVolume(value) {
    this.volume.gain.setTargetAtTime(value ** 2, this.context.currentTime, 0.02);
  }

  // Call once per camera frame. `events` come from StringMaker; `pitchOf` gives a string's Hz.
  update(strings, events, pitchOf) {
    if (!this.voices) return;
    const send = (message) => this.voices.port.postMessage(message);
    for (const [string, { id }] of this.ids) {
      if (strings.includes(string)) continue;
      send({ type: "remove", id });
      this.ids.delete(string);
    }
    for (const { type, string, at, strength } of events) {
      if (!strings.includes(string)) continue;
      if (type === "pluck" && !this.ids.has(string)) this.ids.set(string, { id: this.nextId++ });
      const voice = this.ids.get(string);
      if (voice) send({ type, id: voice.id, at, strength, hz: (voice.hz = pitchOf(string)) });
    }
    for (const [string, voice] of this.ids) {
      const hz = pitchOf(string);
      if (hz !== voice.hz) send({ type: "tune", id: voice.id, hz: (voice.hz = hz) });
    }
  }
}
