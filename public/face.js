// face.js: the realistic page. Simli draws a lip-synced face from the audio.
// The browser hears the caller, the model answers, ElevenLabs speaks.
import { SimliClient, LogLevel } from "simli-client";
import {
  askForMicrophone,
  createChat,
  createEars,
  createWriter,
  micProblem,
  setStatusText,
} from "./session.js";

const video = document.querySelector("#face-video");
const audio = document.querySelector("#face-audio");
const hint = document.querySelector("#hint");
const statusElement = document.querySelector("#status");
const startButton = document.querySelector("#start");
const stopButton = document.querySelector("#stop");
const typed = document.querySelector("#typed");
const sendButton = document.querySelector("#send");
const transcript = document.querySelector("#transcript");
const stage = document.querySelector(".stage");

const CHUNK = 6000;

let simli = null;
let speaking = false;
let starting = false;
let cooldownUntil = 0;

const write = createWriter(transcript);
const status = (text, live = false) => setStatusText(statusElement, text, live);

function hintText(text) {
  hint.textContent = text;
  hint.style.display = text ? "" : "none";
}

/** Simli rejects with a plain string, so "error.message" is often empty. */
function reasonText(reason) {
  if (!reason) return "no reason was given";
  if (typeof reason === "string") return reason;
  if (reason.message) return reason.message;
  try {
    return JSON.stringify(reason);
  } catch {
    return String(reason);
  }
}

/** Waits until the video really draws. A room with no avatar stays black. */
async function waitForPicture(seconds) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (video.videoWidth > 0 && video.readyState >= 2) return true;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

async function openFace() {
  status("Starting the face. This can take a few seconds.");
  const response = await fetch("/api/simli-token", { method: "POST" });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    throw new Error(data.error?.message ?? `The face service answered ${response.status}.`);
  }
  simli = new SimliClient(data.session_token, video, audio, null, LogLevel.WARN);
  simli.on("stop", () => {
    simli = null;
    status("Face session ended.");
  });
  simli.on("error", (reason) => status(`Face error: ${reasonText(reason)}`));
  // The picture arrives before start() settles, and start() can wait for ever,
  // so go on once the video is on screen or after eight seconds.
  await Promise.race([
    simli.start(),
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]);

  if (!(await waitForPicture(10))) {
    throw new Error(
      "the face did not appear. Simli allows one session at a time, so press Stop, wait a minute, then press Start again.",
    );
  }

  hintText("");
  stage.classList.add("live");
  status("The face is ready.");
}

async function stopClient() {
  ears.stop();
  speechSynthesis.cancel();
  if (simli) {
    try {
      await simli.stop();
    } catch {
      // Already gone.
    }
    simli = null;
  }
}

async function closeFace() {
  await stopClient();
  startButton.disabled = false;
  stopButton.disabled = true;
  starting = false;
  status("Idle");
  stage.classList.remove("live");
  hintText("Press Start. The face loads in a few seconds, then speak or type.");
}

/** Sends the words to the face as raw PCM16 at 16 kHz. A key without the
 *  text-to-speech permission gets one plain sentence, not a JSON dump. */
async function sayPcm(text) {
  if (!text) return false;
  if (!simli) {
    status("The face is not started, so her words are only in the conversation box.");
    return false;
  }

  let response;
  try {
    response = await fetch("/api/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
  } catch (error) {
    status(`The voice did not answer: ${error.message}`);
    return false;
  }

  if (!response.ok) {
    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    const message = String(data.error?.message ?? "");
    if (response.status === 402 || /paid_plan|payment_required|library voice|quota|character/i.test(message)) {
      status(
        "Her voice is off right now. She still answers here in the conversation box, so keep typing.",
      );
      return false;
    }
    if (response.status === 401 || response.status === 403 || /permission/i.test(message)) {
      status(
        "The voice key cannot speak. On the ElevenLabs page, turn on Text to Speech for that key. Her words are in the conversation box.",
      );
      return false;
    }
    status(`The voice failed: ${message || response.status}.`);
    return false;
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  // Send the first chunks at once so she starts quickly, then keep pace with
  // speaking time. A burst of the whole sentence can upset the connection.
  let sent = 0;
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    if (!simli) return false;
    simli.sendAudioData(bytes.slice(offset, offset + CHUNK));
    sent += 1;
    if (sent > 3) await new Promise((resolve) => setTimeout(resolve, 150));
  }
  speaking = true;
  window.setTimeout(() => {
    speaking = false;
  }, Math.min(20000, Math.round((bytes.length / 32000) * 1000)));
  return true;
}

const chat = createChat({
  write,
  status,
  reply: async (answer) => {
    const spoken = await sayPcm(answer);
    // Keep a voice problem on screen; do not wipe it with "Ready".
    if (spoken) status(ears.listening ? "Listening…" : "Ready", true);
  },
});

const ears = createEars({
  onText: (text) => {
    void chat.ask(text);
  },
  onStatus: status,
  onHint: hintText,
  onSpeechStart: () => {
    if (!speaking || !simli) return;
    simli.ClearBuffer();
    speaking = false;
  },
});

async function startAll() {
  if (starting) return;

  const waitLeft = cooldownUntil - Date.now();
  if (waitLeft > 0) {
    status(`Please wait ${Math.ceil(waitLeft / 1000)} more seconds. Simli is still closing the last connection.`);
    return;
  }

  starting = true;
  startButton.disabled = true;
  stopButton.disabled = false;
  try {
    await stopClient();
    await openFace();
  } catch (error) {
    const reason = reasonText(error);
    await stopClient();
    stage.classList.remove("live");
    if (/rate limit|close all connections|open session/i.test(reason)) {
      cooldownUntil = Date.now() + 30000;
      status(reason);
    } else {
      cooldownUntil = Date.now() + 15000;
      status(`The face did not start: ${reason}`);
    }
    startButton.disabled = false;
    stopButton.disabled = true;
    starting = false;
    return;
  } finally {
    starting = false;
  }

  // The microphone works the same way as on the free page.
  status("Waiting for the microphone permission…");
  hintText("If a box asks to allow the microphone, click Allow.");
  const outcome = await askForMicrophone();
  if (outcome !== "ok") {
    status("The face is ready, but the microphone is not.");
    hintText(micProblem(outcome));
    return;
  }
  if (!ears.start()) {
    hintText("Type below. The face is ready.");
    return;
  }
  status("Listening…", true);
}

// Close the session when the page goes away, so the one free slot is free
// for the next visit.
window.addEventListener("pagehide", () => {
  try {
    void simli?.stop();
  } catch {
    // Nothing to close.
  }
});

startButton.addEventListener("click", () => {
  void startAll();
});

stopButton.addEventListener("click", () => {
  void closeFace();
});

sendButton.addEventListener("click", () => {
  const text = typed.value;
  typed.value = "";
  void chat.ask(text);
});

typed.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  const text = typed.value;
  typed.value = "";
  void chat.ask(text);
});

// One press sends a ready-made question, so a caller is never stuck.
document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    if (chat.busy) return;
    typed.value = "";
    void chat.ask(chip.dataset.ask || chip.textContent || "");
  });
});

// A small clock, so a caller can see how long the call has run.
const clock = document.querySelector("#call-time");
let clockId = null;
let clockFrom = 0;

function tick() {
  const seconds = Math.floor((Date.now() - clockFrom) / 1000);
  clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function startClock() {
  stopClock();
  clockFrom = Date.now();
  tick();
  clockId = window.setInterval(tick, 1000);
}

function stopClock() {
  if (clockId !== null) window.clearInterval(clockId);
  clockId = null;
  clock.textContent = "";
}

startButton.addEventListener("click", () => {
  window.setTimeout(() => {
    if (simli) startClock();
  }, 1200);
});

stopButton.addEventListener("click", stopClock);
