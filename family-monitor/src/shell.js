/**
 * The app shell: one header, one route table, one content slot.
 *
 * Every string that reaches the document is set with `textContent` — a device id comes from the
 * URL, a device label and a contact name come from the child device, and none of them is markup.
 */
import { formatRoute } from "./domain/router.js";
import { renderDevices } from "./ui/devices.js";
import { renderDetail } from "./ui/detail.js";
import { renderPair } from "./ui/pair.js";
import { renderSettings } from "./ui/settings.js";
import { settleRender } from "./ui/components/settleRender.js";
import { createPwaStatus } from "./ui/components/pwaStatus.js";

const ROUTE_TABLE = [
  { label: "Devices", route: { name: "devices" } },
  { label: "Pair a device", route: { name: "pair" } },
  { label: "Settings", route: { name: "settings" } },
];

/**
 * @param {{ onSignOut?: () => void, headerEmail?: string }} options
 */
export function createShell({ onSignOut = () => {}, headerEmail = "", onApplyUpdate = () => {} } = {}) {
  const root = document.createElement("div");
  root.className = "shell";

  const header = document.createElement("header");
  header.className = "app-header";

  const title = document.createElement("h1");
  title.textContent = "Family Monitor";

  const email = document.createElement("span");
  email.className = "app-email";
  email.textContent = headerEmail;

  const signOut = document.createElement("button");
  signOut.type = "button";
  signOut.textContent = "Sign out";
  signOut.hidden = headerEmail === "";
  signOut.addEventListener("click", () => onSignOut());

  header.append(title, email, signOut);

  const nav = document.createElement("nav");
  nav.className = "app-nav";
  for (const item of ROUTE_TABLE) {
    const link = document.createElement("a");
    link.href = formatRoute(item.route);
    link.textContent = item.label;
    nav.append(link);
  }
  nav.hidden = headerEmail === "";

  const content = document.createElement("main");
  const pwaStatus = createPwaStatus({ onApplyUpdate });

  root.append(header, nav, pwaStatus.element, content);

  function setHeaderEmail(next) {
    const value = next == null ? "" : String(next);
    email.textContent = value;
    signOut.hidden = value === "";
    nav.hidden = value === "";
  }

  function renderRoute(route) {
    if (route.name === "devices") {
      content.replaceChildren(renderDevices());
      return;
    }
    if (route.name === "pair" || route.name === "rebind" || route.name === "pairRebind") {
      content.replaceChildren(renderPair(route));
      return;
    }
    if (route.name === "device") {
      const host = document.createElement("div");
      content.replaceChildren(host);
      settleRender(host, renderDetail(route), {
        replace: true,
        message: "The device page could not be shown.",
        onRetry: () => renderRoute(route),
      });
      return;
    }
    if (route.name === "settings") {
      const host = document.createElement("div");
      content.replaceChildren(host);
      settleRender(host, renderSettings(), {
        replace: true,
        message: "The settings page could not be shown.",
        onRetry: () => renderRoute(route),
      });
      return;
    }
    content.replaceChildren(placeholderFor(route));
  }

  return {
    root,
    setHeaderEmail,
    setPwaState(state) {
      pwaStatus.setState(state);
    },
    /** Render any node into the content slot. */
    renderNode(node) {
      content.replaceChildren(node);
    },
    render: renderRoute,
    /** The honest degrade for a deployment with no injected config: a sentence, not a blank page. */
    renderNotConfigured() {
      const section = document.createElement("section");
      section.className = "route";

      const heading = document.createElement("h2");
      heading.textContent = "Not configured";

      const body = document.createElement("p");
      body.textContent =
        "This deployment has no Firebase web config. Add web/firebase-config.js from the Firebase Web app's settings (it is gitignored, and the release job writes it), then reload.";

      section.append(heading, body);
      content.replaceChildren(section);
    },
    renderMessage(text) {
      const section = document.createElement("section");
      section.className = "route";

      const body = document.createElement("p");
      body.textContent = text;

      section.append(body);
      content.replaceChildren(section);
    },
  };
}

/** A named placeholder per route until the owning bead lands. */
function placeholderFor(route) {
  const section = document.createElement("section");
  section.className = "route";

  const heading = document.createElement("h2");
  const body = document.createElement("p");

  switch (route.name) {
    case "signin":
      heading.textContent = "Sign in";
      body.textContent = "Google sign-in is wired in br-GI-194-02.";
      break;
    case "device":
      heading.textContent = "Device";
      body.textContent = `Device ${route.deviceId} — ${route.pane} pane.`;
      break;
    case "rebind":
      heading.textContent = "Reconnect a device";
      body.textContent = `Reconnect ${route.deviceId}.`;
      break;
    case "pair":
      heading.textContent = "Pair a device";
      body.textContent = "Pairing is wired in br-GI-194-10.";
      break;
    case "pairRebind":
      heading.textContent = "Reconnect a device";
      body.textContent = `Reconnect ${route.deviceId}.`;
      break;
    default:
      heading.textContent = "Devices";
      body.textContent = "The device list is wired in br-GI-194-03.";
      break;
  }

  section.append(heading, body);
  return section;
}
