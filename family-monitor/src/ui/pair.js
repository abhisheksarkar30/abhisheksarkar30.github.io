/**
 * Pair a device: mint a code, show it, and wait. One module, two modes — fresh pairing and the
 * rebind of an existing device (which differs only in the mint argument and the success check).
 */
import { awaitPairing, getRebindResult, mintPairingCode } from "../data/pairing.js";
import { isCodeExpired, PAIRING_CODE_EXPIRY_MS } from "../domain/pairingCode.js";
import { formatRoute } from "../domain/router.js";
import { banner } from "./components/banners.js";
import { createQrCanvas } from "./components/qr.js";
import { settleRender } from "./components/settleRender.js";

export function renderPair(route) {
  const section = document.createElement("section");
  section.className = "route pair";

  const rebindDeviceId = route.name === "rebind" || route.name === "pairRebind"
    ? route.deviceId
    : null;

  const heading = document.createElement("h2");
  heading.textContent = rebindDeviceId === null ? "Pair a device" : "Reconnect a device";

  const body = document.createElement("div");
  body.className = "pair-body";

  section.append(heading, body);

  let generation = 0;
  let timer = null;
  let pollController = null;

  function cleanup() {
    generation += 1;
    if (timer !== null) clearInterval(timer);
    timer = null;
    if (pollController !== null) pollController.abort();
    pollController = null;
  }

  async function start(isFirstAttempt) {
    cleanup();
    const mine = generation;
    body.replaceChildren(message("Creating a pairing code…"));

    const outcome = await mintPairingCode(rebindDeviceId === null ? {} : { rebindDeviceId });
    if (mine !== generation) return;

    if (!outcome.ok) {
      body.replaceChildren(
        banner({
          kind: "error",
          message: isFirstAttempt && outcome.code === "permission-denied"
            ? "Could not create a code — the last one may already have been used. Try again in a moment."
            : outcome.message,
          onRetry: () => startInto(false),
        }),
      );
      return;
    }

    const { code, expiresAtEpochMillis } = outcome.value;

    const qr = createQrCanvas(code);

    const codeBlock = document.createElement("p");
    codeBlock.className = "pair-code";
    codeBlock.textContent = code;

    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy code";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code);
        status.textContent = "Code copied.";
      } catch {
        status.textContent = "Could not copy — select the code and copy it manually.";
      }
    });

    const status = document.createElement("p");
    status.className = "device-meta";

    const remaining = document.createElement("p");
    remaining.className = "pair-remaining";

    const rePair = document.createElement("button");
    rePair.type = "button";
    rePair.textContent = "Create a new code";
    rePair.hidden = true;
    rePair.addEventListener("click", () => startInto(false));

    body.replaceChildren(
      message(
        rebindDeviceId === null
          ? "Scan the QR code on the child's device, or enter this code manually."
          : "Scan the QR code on the child's device to reconnect it, or enter this code manually.",
      ),
      qr,
      codeBlock,
      copy,
      remaining,
      rePair,
      status,
    );

    timer = setInterval(() => {
      const left = expiresAtEpochMillis - Date.now();
      if (left <= 0) {
        remaining.textContent = "This code has expired.";
        rePair.hidden = false;
        if (pollController !== null) pollController.abort();
        pollController = null;
        return;
      }
      remaining.textContent = `Valid for ${formatRemaining(left)}.`;
    }, 1000);

    remaining.textContent = `Valid for ${formatRemaining(expiresAtEpochMillis - Date.now())}.`;

    pollController = new AbortController();
    const polled = await waitForDevice({
      code,
      expiresAtEpochMillis,
      rebindDeviceId,
      signal: pollController.signal,
      isCurrent: () => mine === generation,
    });
    if (mine !== generation) return;

    if (polled.ok) {
      cleanup();
      window.location.hash = formatRoute({
        name: "device",
        deviceId: polled.value.deviceId,
        pane: "dashboard",
      });
      return;
    }

    if (polled.code === "expired") {
      remaining.textContent = "This code has expired.";
      rePair.hidden = false;
      if (timer !== null) clearInterval(timer);
      timer = null;
    }
  }

  /**
   * The one entry point for a mint attempt. `start` writes "Creating a pairing code…" into `body`
   * itself, so a thrown app bug has to be settled here: otherwise that sentence stays on screen for
   * ever, which is the fourth state §3.3 does not allow.
   */
  function startInto(isFirstAttempt) {
    settleRender(body, start(isFirstAttempt), {
      message: "The pairing code could not be created.",
      onRetry: () => startInto(false),
    });
  }

  startInto(true);
  return section;
}

async function waitForDevice({ code, expiresAtEpochMillis, rebindDeviceId, signal, isCurrent }) {
  if (rebindDeviceId === null) {
    return awaitPairing(code, { expiresAtEpochMillis, signal });
  }

  while (!signal.aborted) {
    if (isCodeExpired(expiresAtEpochMillis, Date.now())) {
      return { ok: false, code: "expired", message: "This pairing code has expired.", transient: false };
    }

    const outcome = await getRebindResult(rebindDeviceId, code);
    if (!isCurrent()) return { ok: false, code: "aborted", message: "", transient: false };
    if (outcome.ok && outcome.value === true) return { ok: true, value: { deviceId: rebindDeviceId } };
    if (!outcome.ok && !outcome.transient) return outcome;

    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  return { ok: false, code: "aborted", message: "", transient: false };
}

function formatRemaining(millis) {
  const seconds = Math.max(0, Math.floor(millis / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function message(text) {
  const paragraph = document.createElement("p");
  paragraph.className = "device-meta";
  paragraph.textContent = text;
  return paragraph;
}

export { PAIRING_CODE_EXPIRY_MS };
