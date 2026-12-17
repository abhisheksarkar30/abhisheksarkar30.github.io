/**
 * The sign-in screen: what the app is, one button, and an outcome-driven banner.
 * Every string is set with `textContent`.
 */

/**
 * @param {{ onSignIn: () => void, errorMessage?: string, busy?: boolean }} options
 */
export function renderSignIn({ onSignIn, errorMessage = "", busy = false }) {
  const section = document.createElement("section");
  section.className = "signin";

  const heading = document.createElement("h2");
  heading.textContent = "Family Monitor — Parent";

  const body = document.createElement("p");
  body.textContent =
    "Sign in with the same Google account the parent app uses. You will see only the devices paired to that account.";

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = busy ? "Signing in…" : "Sign in with Google";
  button.disabled = busy;
  button.addEventListener("click", () => onSignIn());

  section.append(heading, body, button);

  if (errorMessage !== "") {
    const banner = document.createElement("p");
    banner.className = "banner banner-error";
    banner.setAttribute("role", "alert");
    banner.textContent = errorMessage;
    section.append(banner);
  }

  return section;
}
