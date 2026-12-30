import { FilesetResolver, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs";
import { HandTracker, StringMaker, WipeDetector, WIPE_WIDTH, WIPE_HEIGHT, stringLength, tension, pitch, noteName } from "./logic.js";

import { Sound } from "./sound.js";
import { PEDALS } from "./pedals.js";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";
const MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const NOTE_TIME = 2000; // ms a plucked string shows its note
const PALETTE = ["#ffd166", "#ff6b6b", "#4cc9f0", "#7ae582", "#ffffff"];

const $ = (id) => document.getElementById(id);
const video = $("video"), canvas = $("view"), ctx = canvas.getContext("2d");
const sound = new Sound(new AudioContext({ latencyHint: "interactive" }));
const tracker = new HandTracker();
const maker = new StringMaker();
const wipes = new WipeDetector();
const small = Object.assign(document.createElement("canvas"), { width: WIPE_WIDTH, height: WIPE_HEIGHT });
const smallCtx = small.getContext("2d", { willReadFrequently: true });
smallCtx.imageSmoothingQuality = "high";

let landmarker = null;
let stream = null;
let cameraRequest = 0;
let lastVideoTime = -1;
let lastFrame = performance.now();
let colorIndex = 0;
let problem = "";
let soundProblem = "";
let wipedAt = -Infinity;

const nextColor = () => $("color").value || PALETTE[colorIndex++ % PALETTE.length];
const aspect = () => video.videoWidth / video.videoHeight;

// ---------- Setup ----------

async function loadModel() {
  const files = await FilesetResolver.forVisionTasks(WASM);
  const create = (delegate) => HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: "VIDEO",
    numHands: 2,
  });
  try {
    landmarker = await create("GPU");
  } catch (error) {
    console.warn("GPU unavailable, using CPU", error);
    landmarker = await create("CPU");
  }
}

async function startCamera(deviceId) {
  const request = ++cameraRequest;
  stream?.getTracks().forEach((t) => t.stop());
  const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
  try {
    let next;
    try {
      next = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { ...size, deviceId: { exact: deviceId } } : size });
    } catch (error) {
      // The remembered camera may be unplugged.
      if (!deviceId || !["OverconstrainedError", "NotFoundError"].includes(error.name)) throw error;
      next = await navigator.mediaDevices.getUserMedia({ video: size });
    }
    if (request !== cameraRequest) return next.getTracks().forEach((t) => t.stop());
    stream = next;
    video.srcObject = stream;
    await video.play();
    lastVideoTime = -1;
    problem = "";
    const track = stream.getVideoTracks()[0];
    track.addEventListener("ended", () => {
      if (request === cameraRequest) problem = "The camera disconnected. Plug it back in or choose another one.";
    });
    await listCameras(track.getSettings().deviceId);
  } catch (error) {
    if (request !== cameraRequest) return;
    console.error(error);
    problem = {
      NotAllowedError: "Camera access is blocked. Allow it from the icon in the address bar, then reload.",
      NotFoundError: "No camera found. Plug one in and it will start.",
      NotReadableError: "The camera is busy. Close other apps using it (Zoom, Teams), then reload.",
    }[error.name] ?? `The camera could not start: ${error.message}`;
    await listCameras(deviceId);
  }
}

async function listCameras(currentId) {
  const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  $("camera").replaceChildren(...cameras.map((c, i) => new Option(c.label || `Camera ${i + 1}`, c.deviceId, false, c.deviceId === currentId)));
}

// ---------- Every frame ----------

function track(now) {
  if (!landmarker || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  watchForWipe(now);
  const result = landmarker.detectForVideo(video, now);
  // Mirror x so moving your right hand moves the right side of the screen.
  const hands = result.landmarks.map((points) => ({
    points: points.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })),
  }));
  maker.update(tracker.update(hands, now, aspect()), now, aspect(), nextColor);
  sound.update(maker.strings, maker.events, (s) => pitch(stringLength(s, aspect()), maker.flexibility));
}

function watchForWipe(now) {
  if (!wipes.wants(now)) return;
  smallCtx.drawImage(video, 0, 0, WIPE_WIDTH, WIPE_HEIGHT);
  const { data } = smallCtx.getImageData(0, 0, WIPE_WIDTH, WIPE_HEIGHT);
  const grey = new Uint8Array(WIPE_WIDTH * WIPE_HEIGHT);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.3 * data[4 * i] + 0.59 * data[4 * i + 1] + 0.11 * data[4 * i + 2];
  // Pulling a string across the screen is not a wipe.
  const busy = maker.strings.some((s) => s.ends.some((e) => e.hand));
  if (wipes.update(grey, now) && !busy && maker.strings.length) {
    maker.clear();
    wipedAt = now;
  }
}

function fitCanvas() {
  const { clientWidth: w, clientHeight: h } = $("stage");
  const width = Math.min(w, h * aspect()), height = width / aspect();
  const pw = Math.round(width * devicePixelRatio), ph = Math.round(height * devicePixelRatio);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
}

function drawString(s) {
  const W = canvas.width, H = canvas.height, { nodes } = s;
  const path = new Path2D();
  path.moveTo(nodes[0].x * W, nodes[0].y * H);
  for (let i = 1; i < nodes.length - 1; i++) {
    const n = nodes[i], next = nodes[i + 1];
    const last = i === nodes.length - 2;
    path.quadraticCurveTo(n.x * W, n.y * H, (last ? next.x : (n.x + next.x) / 2) * W, (last ? next.y : (n.y + next.y) / 2) * H);
  }
  // Tighter strings are drawn thinner.
  const width = H * 0.006 * Math.sqrt(tension(1) / tension(stringLength(s, aspect())));
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.strokeStyle = "#0008";
  ctx.lineWidth = width + H * 0.005;
  ctx.stroke(path);
  ctx.strokeStyle = ctx.fillStyle = s.color;
  ctx.lineWidth = width;
  ctx.stroke(path);
  for (const end of s.ends) {
    ctx.beginPath();
    ctx.arc(end.x * W, end.y * H, H * 0.01, 0, 7);
    ctx.fill();
  }
}

// Names the note a plucked string makes, above its middle, fading as it rings out.
function drawNote(s, now) {
  const fade = 1 - (now - s.pluckedAt) / NOTE_TIME;
  if (fade <= 0) return;
  const W = canvas.width, H = canvas.height, [a, b] = s.ends;
  const hz = pitch(stringLength(s, aspect()), maker.flexibility);
  const x = ((a.x + b.x) / 2) * W, y = Math.max(((a.y + b.y) / 2 - 0.05) * H, H * 0.1);
  ctx.save();
  ctx.globalAlpha = Math.min(1, fade * 2);
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#000b";
  ctx.lineWidth = H * 0.008;
  for (const [text, size, up] of [[noteName(hz), 0.055, 0.028], [`${Math.round(hz)} Hz`, 0.024, 0]]) {
    ctx.font = `600 ${H * size}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillStyle = s.color;
    ctx.strokeText(text, x, y - up * H);
    ctx.fillText(text, x, y - up * H);
  }
  ctx.restore();
}

function draw(showHands) {
  const W = canvas.width, H = canvas.height;
  ctx.save();
  ctx.scale(-1, 1);
  ctx.drawImage(video, -W, 0, W, H);
  ctx.restore();
  maker.strings.forEach(drawString);
  if (!showHands) return;
  for (const s of maker.strings) drawNote(s, performance.now());
  for (const hand of tracker.tracks) if (hand.visible) drawHand(hand);
}

// Thin lines through every tracked joint and a dot on each fingertip that can play.
// A ring between thumb and index appears as they come together, and fills when pinching.
// It is dashed when the thumb is hidden, since a new pinch cannot be seen then.
function drawHand(hand) {
  const W = canvas.width, H = canvas.height;
  ctx.strokeStyle = ctx.fillStyle = "#fff";
  ctx.lineWidth = H * 0.002;
  for (const finger of hand.fingers) {
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    for (const q of finger.joints) ctx.lineTo(q.x * W, q.y * H);
    ctx.stroke();
    if (!finger.straight || hand.pinching) continue;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(finger.tip.x * W, finger.tip.y * H, H * 0.008, 0, 7);
    ctx.fill();
  }
  const closeness = hand.pinching ? 1 : 2 - hand.gap / tracker.threshold;
  if (closeness > 0) {
    ctx.globalAlpha = Math.min(closeness, 1);
    ctx.lineWidth = H * 0.004;
    ctx.beginPath();
    ctx.arc(hand.x * W, hand.y * H, H * (hand.pinching ? 0.016 : 0.022), 0, 7);
    ctx.setLineDash(hand.hidden ? [H * 0.01, H * 0.01] : []);
    ctx.stroke();
    ctx.setLineDash([]);
    if (hand.pinching) ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function showStatus() {
  const seen = tracker.tracks.length;
  let text = problem;
  if (!text) {
    if (!video.videoWidth) text = "Waiting for the camera. Allow access if your browser asks.";
    else if (!landmarker) text = "Loading hand tracking…";
    else if (performance.now() - wipedAt < 4000 && !maker.strings.length) text = "Wiped clean. Press Z to bring the strings back.";
    else if (!maker.strings.length) text = seen < 2 ? "Hold both hands up to the camera." : "Pinch with both hands, pull apart, then let go.";
    if (video.videoWidth && soundProblem) text = `${text} ${soundProblem}`.trim();
    // Browsers keep pages silent until the first click or key press.
    else if (video.videoWidth && sound.context.state === "suspended") text = `${text} Click anywhere to turn on sound.`.trim();
  }
  if ($("status").textContent !== text) $("status").textContent = text;
  $("status").classList.toggle("error", !!problem);
}

function frame(now) {
  requestAnimationFrame(frame);
  if (video.videoWidth && video.readyState >= 2) {
    fitCanvas();
    track(now);
    maker.animate((now - lastFrame) / 1000, aspect());
    draw(true);
  }
  lastFrame = now;
  showStatus();
}

// ---------- Controls ----------

function save() {
  if (!video.videoWidth) return;
  draw(false);
  canvas.toBlob((blob) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `pinch-strings-${Date.now()}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
}

const actions = { undo: () => maker.undo(), clear: () => maker.clear(), save };
for (const [id, run] of Object.entries(actions)) $(id).addEventListener("click", run);
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.matches("select")) return;
  actions[{ z: "undo", c: "clear", s: "save" }[e.key.toLowerCase()]]?.();
});
$("camera").addEventListener("change", (e) => {
  localStorage.setItem("camera", e.target.value);
  startCamera(e.target.value);
});
$("sensitivity").value = localStorage.getItem("pinchGap") ?? tracker.threshold;
tracker.threshold = Number($("sensitivity").value);
$("sensitivity").addEventListener("input", (e) => {
  tracker.threshold = Number(e.target.value);
  localStorage.setItem("pinchGap", e.target.value);
});

// The slider moves in doublings: 0 is nylon, 1 is twice as flexible, -1 is half.
function setFlexibility(value) {
  maker.flexibility = 2 ** value;
  const text = value === 0 ? "nylon" : `${Number(maker.flexibility.toFixed(2))}× nylon`;
  $("flexibility").setAttribute("aria-valuetext", text);
  $("flexibilityValue").textContent = text;
}
$("flexibility").value = localStorage.getItem("flexibility") ?? 0;
setFlexibility(Number($("flexibility").value));
$("flexibility").addEventListener("input", (e) => {
  setFlexibility(Number(e.target.value));
  localStorage.setItem("flexibility", e.target.value);
});

// ---------- Sound and pedals ----------

function setVolume() {
  sound.setVolume(Number($("volume").value));
}
$("volume").value = localStorage.getItem("volume") ?? 0.8;
setVolume();
$("volume").addEventListener("input", () => {
  setVolume();
  localStorage.setItem("volume", $("volume").value);
});

// { pedal id: { on, knob id: 0..1 } }
let saved = {};
try {
  saved = JSON.parse(localStorage.getItem("pedals")) ?? {};
} catch { /* start with the usual settings */ }
const settings = {};
const flip = {};

for (const [i, pedal] of PEDALS.entries()) {
  const state = (settings[pedal.id] = { on: pedal.id === "reverb", ...Object.fromEntries(pedal.knobs.map((k) => [k.id, k.start])), ...saved[pedal.id] });
  const box = document.createElement("section");
  box.className = "pedal";
  box.style.setProperty("--color", pedal.color);
  const button = Object.assign(document.createElement("button"), { textContent: pedal.name, title: `${pedal.about}. Key: ${i + 1}` });
  box.append(button);
  const store = () => localStorage.setItem("pedals", JSON.stringify(settings));
  const showOn = () => {
    button.setAttribute("aria-pressed", state.on);
    box.classList.toggle("on", state.on);
  };
  flip[i + 1] = () => {
    state.on = !state.on;
    showOn();
    sound.board?.toggle(pedal.id, state.on);
    store();
  };
  button.addEventListener("click", flip[i + 1]);
  showOn();
  for (const knob of pedal.knobs) {
    const label = document.createElement("label"), value = document.createElement("output");
    const slider = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 1, step: 0.01, value: state[knob.id] });
    const show = () => {
      value.textContent = knob.show(state[knob.id]);
      slider.setAttribute("aria-valuetext", value.textContent);
    };
    slider.addEventListener("input", () => {
      state[knob.id] = Number(slider.value);
      show();
      sound.board?.turn(pedal.id, knob.id, state[knob.id]);
      store();
    });
    show();
    label.append(knob.name, slider, value);
    box.append(label);
  }
  $("pedals").append(box);
}
addEventListener("keydown", (e) => {
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !e.target.matches("select")) flip[e.key]?.();
});

$("showPedals").addEventListener("click", () => showPedals($("pedals").hidden));
function showPedals(shown) {
  $("pedals").hidden = !shown;
  $("showPedals").setAttribute("aria-expanded", shown);
  localStorage.setItem("showPedals", shown);
}
showPedals(localStorage.getItem("showPedals") !== "false");

for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => {
  if (sound.context.state === "suspended") sound.context.resume();
});
sound.load().then(() => {
  for (const pedal of PEDALS) {
    for (const knob of pedal.knobs) sound.board.turn(pedal.id, knob.id, settings[pedal.id][knob.id]);
    sound.board.toggle(pedal.id, settings[pedal.id].on);
  }
}).catch((error) => {
  console.error(error);
  soundProblem = "Sound could not start. Reload to try again.";
});

requestAnimationFrame(frame);
if (navigator.mediaDevices) {
  startCamera(localStorage.getItem("camera"));
  navigator.mediaDevices.addEventListener("devicechange", () => {
    const live = stream?.getVideoTracks()[0];
    if (live?.readyState === "live") listCameras(live.getSettings().deviceId);
    else startCamera(localStorage.getItem("camera"));
  });
} else {
  problem = "This page needs to be opened from start.bat to use the camera.";
}
loadModel().catch((error) => {
  console.error(error);
  problem = "Hand tracking could not load. Check your internet connection, then reload.";
});
