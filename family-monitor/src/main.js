import { parseRoute } from "./domain/router.js";
import { createShell } from "./shell.js";
import { initFirebase } from "./firebase.js";
import { signIn, signOutAndClear, watchAuth } from "./auth.js";
import { renderSignIn } from "./ui/signin.js";
import { applyPreferences, readPreferences } from "./data/preferences.js";
import { initPwa, applyUpdate } from "./data/pwa.js";

applyPreferences(readPreferences());

const appRoot = document.getElementById("app");
const shell = createShell({ headerEmail: "", onSignOut: handleSignOut, onApplyUpdate: applyUpdate });

let authState = { status: "loading" };
let signingIn = false;
let signInError = "";
let blocked = false;

if (appRoot !== null) {
  appRoot.replaceChildren(shell.root);
}

initPwa({ onChange: (state) => shell.setPwaState(state) });

/** The visible half of "never a blank page": an app bug is rendered, not swallowed. */
function renderFatal(error) {
  const box = document.createElement("section");
  box.className = "fatal";

  const heading = document.createElement("h2");
  heading.textContent = "Something went wrong";

  const detail = document.createElement("p");
  detail.textContent = error instanceof Error ? error.message : String(error);

  box.append(heading, detail);
  (appRoot === null ? document.body : appRoot).replaceChildren(box);
}

async function handleSignIn() {
  if (signingIn) return;
  signingIn = true;
  signInError = "";
  renderCurrent();

  try {
    const outcome = await signIn();
    if (!outcome.ok) signInError = outcome.message;
  } catch (error) {
    // The auth surface returns an outcome and never throws; a throw here is an app bug, and an app
    // bug must still release the "Signing in…" button (§3.3) rather than disable it for ever.
    signInError =
      error instanceof Error && error.message !== "" ? error.message : "Sign-in failed.";
  } finally {
    signingIn = false;
  }
  renderCurrent();
}

async function handleSignOut() {
  const outcome = await signOutAndClear();
  if (!outcome.ok) signInError = outcome.message;
  authState = { status: "signedOut" };
  renderCurrent();
}

function onAuthChanged(state) {
  authState = state;
  if (state.status === "signedIn") {
    shell.setHeaderEmail(state.email);
    signInError = "";
  } else {
    shell.setHeaderEmail("");
  }
  renderCurrent();
}

/** Signed out always lands on the sign-in screen, whatever the hash says. */
function renderCurrent() {
  if (blocked) return;

  if (authState.status === "loading") {
    shell.renderMessage("Checking your session…");
    return;
  }

  if (authState.status === "not-configured") {
    shell.renderNotConfigured();
    return;
  }

  if (authState.status === "signedOut") {
    shell.renderNode(renderSignIn({ onSignIn: handleSignIn, errorMessage: signInError, busy: signingIn }));
    return;
  }

  const route = parseRoute(window.location.hash);
  if (route.name === "signin") {
    window.location.hash = "#/devices";
    return;
  }

  shell.render(route);
}

/** The app's only top-level render catch: a thrown bug renders an error state, never a blank page. */
function safeRender() {
  try {
    renderCurrent();
  } catch (error) {
    blocked = true;
    renderFatal(error);
  }
}

async function boot() {
  const init = await initFirebase();
  if (!init.ok) {
    authState = { status: "not-configured" };
    if (init.code !== "not-configured") signInError = init.message;
    safeRender();
    return;
  }

  watchAuth(onAuthChanged);
  safeRender();
}

window.addEventListener("hashchange", safeRender);
boot();
