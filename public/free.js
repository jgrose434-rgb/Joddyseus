// free.js: the free page. The browser hears and speaks, the model answers.
import {
  askForMicrophone,
  createChat,
  createEars,
  createWriter,
  micProblem,
  setStatusText,
} from "./session.js";

const face = document.querySelector("#face");
const hint = document.querySelector("#hint");
const statusElement = document.querySelector("#status");
const startButton = document.querySelector("#start");
const stopButton = document.querySelector("#stop");
const typed = document.querySelector("#typed");
const sendButton = document.querySelector("#send");
const voiceSelect = document.querySelector("#voice");
const transcript = document.querySelector("#transcript");

let speaking = false;
let voice = null;

const write = createWriter(transcript);
const status = (text, live = false) => setStatusText(statusElement, text, live);

function hintText(text) {
  hint.textContent = text || "Listening…";
}

function pickVoice() {
  const english = speechSynthesis.getVoices().filter((item) => /^en/i.test(item.lang));
  if (!english.length) return null;
  return (
    english.find((item) => /natural|neural|google|aria|jenny|guy/i.test(item.name)) ??
    english.find((item) => /en-CA/i.test(item.lang)) ??
    english[0]
  );
}

/** Fills the voice list. A better voice in the list is used first. */
function fillVoices() {
  if (!voiceSelect) return;
  const english = speechSynthesis.getVoices().filter((item) => /^en/i.test(item.lang));
  const wanted = voiceSelect.value || voice?.name || "";
  voiceSelect.replaceChildren();
  for (const item of english) {
    const option = document.createElement("option");
    option.value = item.name;
    option.textContent = `${item.name} (${item.lang})`;
    voiceSelect.append(option);
  }
  const chosen = english.find((item) => item.name === wanted) ?? pickVoice();
  if (chosen) voiceSelect.value = chosen.name;
  voice = chosen ?? null;
}

function speak(text) {
  if (!text) return;
  const utterance = new SpeechSynthesisUtterance(text);
  if (voice) utterance.voice = voice;
  utterance.rate = 1.02;
  speaking = true;
  face.classList.add("speaking");
  const done = () => {
    speaking = false;
    face.classList.remove("speaking");
  };
  utterance.onend = done;
  utterance.onerror = done;
  speechSynthesis.speak(utterance);
}

const chat = createChat({
  write,
  status,
  reply: async (answer) => {
    speak(answer);
  },
});

const ears = createEars({
  onText: (text) => {
    void chat.ask(text);
  },
  onStatus: status,
  onHint: hintText,
  onSpeechStart: () => {
    if (!speaking) return;
    speechSynthesis.cancel();
    speaking = false;
    face.classList.remove("speaking");
  },
});

async function startListening() {
  status("Waiting for the microphone permission…");
  hint.textContent = "If a box asks to allow the microphone, click Allow.";
  const outcome = await askForMicrophone();
  if (outcome !== "ok") {
    status("The microphone is not ready.");
    hint.textContent = micProblem(outcome);
    return;
  }
  if (!ears.start()) return;
  startButton.disabled = true;
  stopButton.disabled = false;
  status("Listening…", true);
}

function stopListening() {
  ears.stop();
  speechSynthesis.cancel();
  speaking = false;
  face.classList.remove("speaking");
  startButton.disabled = false;
  stopButton.disabled = true;
  status("Idle");
  hint.textContent = "Press Start to talk again.";
}

voice = pickVoice();
speechSynthesis.addEventListener("voiceschanged", fillVoices);
voiceSelect?.addEventListener("change", () => {
  voice = speechSynthesis.getVoices().find((item) => item.name === voiceSelect.value) ?? voice;
});
fillVoices();

startButton.addEventListener("click", () => {
  void startListening();
});
stopButton.addEventListener("click", () => stopListening());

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

