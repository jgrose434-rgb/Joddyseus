// app.js: runs in the browser. Starts the voice conversation, shows the
// persona, writes down the words, and forwards tool calls to our server.
import { createNuanceConversation } from "@nuancelabs/js-sdk";

const video = document.querySelector("#avatar-video");
const audio = document.querySelector("#avatar-audio");
const idle = document.querySelector("#idle");
const transcript = document.querySelector("#transcript");
const status = document.querySelector("#status");
const startButton = document.querySelector("#start");
const hangUpButton = document.querySelector("#hang-up");
const selfView = document.querySelector("#self-view");
const cameraSelect = document.querySelector("#camera");
const useCamera = document.querySelector("#use-camera");

let maxSessionSeconds = 300;
let heard = "";

function setStatus(text, live = false) {
  status.textContent = text;
  status.classList.toggle("live", live);
}

function write(line) {
  transcript.textContent += line;
  transcript.scrollTop = transcript.scrollHeight;
}

async function fetchToken() {
  const camera = useCamera.checked ? 1 : 0;
  const response = await fetch(`/api/nuance-token?camera=${camera}`, { method: "POST" });
  if (!response.ok) {
    let body = {};
    try {
      body = await response.json();
    } catch {
      body = {};
    }
    const reason = body.error ?? {};
    if (reason.code === "credits_spent") {
      const when = reason.renews_at
        ? new Date(reason.renews_at).toLocaleString()
        : "later today";
      throw new Error(`No call credits left today. They come back at ${when}.`);
    }
    throw new Error(reason.message ?? `The server answered ${response.status}.`);
  }
  const data = await response.json();
  if (Array.isArray(data.warnings) && data.warnings.length) {
    console.warn("Token warnings:", data.warnings);
  }
  return data.token;
}

const conversation = createNuanceConversation({
  token: fetchToken,
  // Read again for each connection, so the picker and the checkbox count.
  mediaDevices: () => ({
    cameraEnabled: useCamera.checked,
    cameraId: cameraSelect.value || undefined,
  }),
  maxSessionSeconds,
});

conversation.onChange((event) => {
  if (event.type === "tracks-changed") {
    conversation.avatar.videoTrack?.attach(video);
    conversation.avatar.audioTrack?.attach(audio);
    // The local camera, so you can see what the phone sends.
    const self = conversation.user?.videoTrack;
    if (self) {
      self.attach(selfView);
      selfView.style.display = "block";
    }
    idle.style.display = "none";
  }
  if (event.type === "avatar-presented") {
    setStatus("Live. Speak now.", true);
    void conversation.sendInterfaceEvent({
      type: "response.create",
      response: {
        instructions:
          "Greet the caller in one short sentence, say you are the assistant, and ask how you can help.",
      },
    });
  }
  if (event.type === "session-ended") {
    conversation.user?.videoTrack?.detach();
    selfView.style.display = "none";
    setStatus(`Call ended (${event.reason ?? "closed"}).`);
    startButton.disabled = false;
    hangUpButton.disabled = true;
  }
});

conversation.onInterfaceEvent((event) => {
  if (event.type === "session.input_transcript.delta") {
    heard += String(event.delta ?? "");
  }
  if (event.type === "session.output_transcript.delta") {
    write(String(event.delta));
  }
  if (event.type === "session.input_transcript.done") {
    const said = event.transcript ?? event.text ?? heard;
    heard = "";
    write(`\n\nYou: ${said}\n\n`);
  }
  if (event.type === "session.closed") {
    write(`\n\n(Conversation over: ${event.reason})\n`);
  }
  if (event.type === "error") {
    console.warn("Nuance error:", event.error);
  }
});

conversation.onToolCall(async (call) => {
  try {
    const response = await fetch("/api/tools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: call.name, arguments: call.arguments ?? {} }),
    });
    const result = await response.json();
    await conversation.sendToolResult(call.callId, result);
  } catch (error) {
    await conversation.sendToolResult(call.callId, {
      error: { message: `The tool ${call.name} did not answer.` },
    });
  }
});

/** Fills the camera list. Labels need camera permission, so this runs again
 *  after a call starts. DroidCam is picked first when it is there. */
async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cameras = devices.filter((device) => device.kind === "videoinput");
    const chosen = cameraSelect.value;
    cameraSelect.replaceChildren();
    cameras.forEach((camera, index) => {
      const option = document.createElement("option");
      option.value = camera.deviceId;
      option.textContent = camera.label || `Camera ${index + 1}`;
      cameraSelect.append(option);
    });
    if (!cameras.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No camera found";
      cameraSelect.append(option);
      return;
    }
    const phone = cameras.find((camera) => /droidcam|phone|virtual/i.test(camera.label));
    cameraSelect.value = chosen || phone?.deviceId || cameras[0].deviceId;
  } catch (error) {
    console.warn("Could not list cameras:", error);
  }
}

cameraSelect.addEventListener("change", async () => {
  if (conversation.state !== "connected" || !cameraSelect.value) return;
  try {
    await conversation.user.setCamera(cameraSelect.value);
  } catch (error) {
    console.warn("Could not switch camera:", error);
  }
});

navigator.mediaDevices?.addEventListener?.("devicechange", listCameras);
listCameras();

startButton.addEventListener("click", async () => {
  startButton.disabled = true;
  setStatus("Starting. This can take up to 30 seconds.");
  transcript.textContent = "";
  try {
    await conversation.connect();
    hangUpButton.disabled = false;
    void listCameras();
  } catch (error) {
    setStatus(`Could not start: ${error.message}`);
    startButton.disabled = false;
  }
});

hangUpButton.addEventListener("click", async () => {
  hangUpButton.disabled = true;
  await conversation.disconnect();
  startButton.disabled = false;
  setStatus("Call ended.");
});

