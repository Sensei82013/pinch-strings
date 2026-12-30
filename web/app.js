import { FilesetResolver, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs";
import { HandTracker, StringMaker } from "./logic.js";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";
const MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const PALETTE = ["#ffd166", "#ff6b6b", "#4cc9f0", "#7ae582", "#ffffff"];

const $ = (id) => document.getElementById(id);
const video = $("video"), canvas = $("view"), ctx = canvas.getContext("2d");
const tracker = new HandTracker();
const maker = new StringMaker();

let landmarker = null;
let stream = null;
let cameraRequest = 0;
let lastVideoTime = -1;
let lastFrame = performance.now();
let colorIndex = 0;
let problem = "";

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
  const result = landmarker.detectForVideo(video, now);
  // Mirror x so moving your right hand moves the right side of the screen.
  const hands = result.landmarks.map((points, i) => ({
    points: points.map((p) => ({ x: 1 - p.x, y: p.y })),
    world: result.worldLandmarks[i],
  }));
  maker.update(tracker.update(hands, now, aspect()), now, aspect(), nextColor);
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
  const W = canvas.width, H = canvas.height, [a, b] = s.ends;
  // Control point that makes the curve pass through the springy middle.
  const cx = 2 * s.mid.x - (a.x + b.x) / 2, cy = 2 * s.mid.y - (a.y + b.y) / 2;
  const path = new Path2D();
  path.moveTo(a.x * W, a.y * H);
  path.quadraticCurveTo(cx * W, cy * H, b.x * W, b.y * H);
  ctx.lineCap = "round";
  ctx.strokeStyle = "#0008";
  ctx.lineWidth = H * 0.012;
  ctx.stroke(path);
  ctx.strokeStyle = ctx.fillStyle = s.color;
  ctx.lineWidth = H * 0.006;
  ctx.stroke(path);
  for (const end of s.ends) {
    ctx.beginPath();
    ctx.arc(end.x * W, end.y * H, H * 0.01, 0, 7);
    ctx.fill();
  }
}

function draw(showHands) {
  const W = canvas.width, H = canvas.height;
  ctx.save();
  ctx.scale(-1, 1);
  ctx.drawImage(video, -W, 0, W, H);
  ctx.restore();
  maker.all().forEach(drawString);
  if (!showHands) return;
  // A ring at each thumb and index finger: open when apart, filled when pinching.
  for (const hand of tracker.tracks) {
    if (!hand.visible) continue;
    ctx.beginPath();
    ctx.arc(hand.x * W, hand.y * H, H * (hand.pinching ? 0.016 : 0.026), 0, 7);
    ctx.lineWidth = H * 0.004;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    if (hand.pinching) {
      ctx.fillStyle = "#fff";
      ctx.fill();
    }
  }
}

function showStatus() {
  const seen = tracker.tracks.length;
  let text = problem;
  if (!text) {
    if (!video.videoWidth) text = "Waiting for the camera. Allow access if your browser asks.";
    else if (!landmarker) text = "Loading hand tracking…";
    else if (!maker.all().length) text = seen < 2 ? "Hold both hands up to the camera." : "Pinch with both hands, pull apart, then let go.";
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
$("sensitivity").value = localStorage.getItem("sensitivity") ?? tracker.threshold;
tracker.threshold = Number($("sensitivity").value);
$("sensitivity").addEventListener("input", (e) => {
  tracker.threshold = Number(e.target.value);
  localStorage.setItem("sensitivity", e.target.value);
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
