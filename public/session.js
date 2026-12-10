// session.js: the parts the free page and the face page share. The microphone,
// the chat turn and the status line behave the same on both.

export function setStatusText(element, text, live = false) {
  element.textContent = text;
  element.classList.toggle("live", live);
}

/** Returns a function that writes one line into the transcript. */
export function createWriter(element) {
  return (line) => {
    element.textContent += line;
    element.scrollTop = element.scrollHeight;
  };
}

/** Asks for the microphone once. The permission box can hang for ever, so this
 *  stops waiting after a few seconds and says so. */
export async function askForMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) return "no-device-api";
  const request = navigator.mediaDevices.getUserMedia({ audio: true });
  request.then((stream) => stream.getTracks().forEach((track) => track.stop())).catch(() => {});
  const outcome = request.then(() => "ok").catch((error) => error?.name ?? "error");
  const limit = new Promise((resolve) => setTimeout(() => resolve("no-answer"), 8000));
  return Promise.race([outcome, limit]);
}

/** One plain sentence for a microphone outcome that is not "ok". */
export function micProblem(outcome) {
  if (outcome === "no-answer") {
    return "The microphone question got no answer. Click Allow in the box at the top, then press Start again. You can type below.";
  }
  if (outcome === "no-device-api") {
    return "This browser cannot use a microphone. You can type below.";
  }
  if (
    outcome === "NotAllowedError" ||
    outcome === "PermissionDeniedError" ||
    outcome === "SecurityError"
  ) {
    return "The browser blocks the microphone. Click the padlock left of the address, set Microphone to Allow, then reload this page. You can type below meanwhile.";
  }
  return `The microphone did not open: ${outcome}. You can type below.`;
}

/** The chat turn: one question, one answer, written in the transcript, then
 *  handed to whatever speaks it. */
export function createChat({ write, status, reply }) {
  const history = [];
  let busy = false;
  // One visitor keeps one conversation on the server, so the inbox stays clean.
  // The secret proves the conversation belongs to this visitor.
  let conversationId = null;
  let conversationKey = "";

  async function ask(text) {
    const clean = String(text ?? "").trim();
    if (!clean || busy) return null;
    busy = true;
    history.push({ role: "user", content: clean });
    write(`\nYou: ${clean}\n`);
    status("Thinking…");
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history.slice(-12),
          conversation_id: conversationId,
          conversation_key: conversationKey,
        }),
      });
      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }
      if (!response.ok) {
        throw new Error(data.error?.message ?? `The server answered ${response.status}.`);
      }
      if (Number.isInteger(data.conversation_id)) {
        conversationId = data.conversation_id;
        conversationKey = String(data.conversation_key ?? "");
      }
      const answer = String(data.reply ?? "").trim() || "Sorry, I did not get an answer.";
      history.push({ role: "assistant", content: answer });
      write(`Sonia: ${answer}\n`);
      await reply(answer);
      return answer;
    } catch (error) {
      status(`Could not answer: ${error.message}`);
      return null;
    } finally {
      busy = false;
    }
  }

  return {
    ask,
    get busy() {
      return busy;
    },
  };
}

/** The ears: the browser's speech recognition, restarted after each pause. */
export function createEars({ onText, onStatus, onHint, onSpeechStart, lang = "en-CA" }) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let listening = false;

  function start() {
    if (!SpeechRecognition) {
      onStatus("This browser cannot hear you. Type below instead.");
      return false;
    }
    if (listening) return true;

    recognition = new SpeechRecognition();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let finalText = "";
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interimText += result[0].transcript;
      }
      onHint(interimText.trim());
      if (finalText.trim()) {
        onHint("");
        onText(finalText);
      }
    };

    recognition.onspeechstart = () => onSpeechStart?.();

    recognition.onerror = (event) => {
      const reason = event.error;
      if (reason === "no-speech" || reason === "aborted") return;
      if (reason === "network") {
        stop();
        onStatus("The browser's speech service did not answer. Type below, or try Chrome.");
        return;
      }
      if (reason === "not-allowed" || reason === "service-not-allowed") {
        stop();
        onStatus("Microphone blocked. Allow it, then press Start again.");
        return;
      }
      onStatus(`Microphone problem: ${reason}.`);
    };

    recognition.onend = () => {
      if (!listening) return;
      try {
        recognition.start();
      } catch {
        // It restarts itself; nothing to do.
      }
    };

    listening = true;
    recognition.start();
    return true;
  }

  function stop() {
    listening = false;
    try {
      recognition?.stop();
    } catch {
      // Already stopped.
    }
    recognition = null;
  }

  return {
    start,
    stop,
    get listening() {
      return listening;
    },
  };
}
