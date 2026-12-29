/**
 * The sign-in screen: what the app is, the opt-in "stay signed in" checkbox, one button, and an
 * outcome-driven banner. Every string is set with `textContent`.
 */

/**
 * @param {{
 *   onSignIn: (keepSignedIn: boolean) => void,
 *   errorMessage?: string,
 *   busy?: boolean,
 *   keepSignedIn?: boolean,
 *   onKeepSignedInChange?: (keepSignedIn: boolean) => void,
 * }} options
 */
export function renderSignIn({
  onSignIn,
  errorMessage = "",
  busy = false,
  keepSignedIn = false,
  onKeepSignedInChange = () => {},
}) {
  const section = document.createElement("section");
  section.className = "signin";

  const heading = document.createElement("h2");
  heading.textContent = "Family Monitor — Parent";

  const body = document.createElement("p");
  body.textContent =
    "Sign in with the same Google account the parent app uses. You will see only the devices paired to that account.";

  const keepRow = document.createElement("label");
  keepRow.className = "checkbox-row";
  keepRow.htmlFor = "signin-keep-signed-in";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.id = "signin-keep-signed-in";
  checkbox.checked = keepSignedIn === true;
  checkbox.addEventListener("change", () => onKeepSignedInChange(checkbox.checked));

  const keepLabel = document.createElement("span");
  keepLabel.textContent = "Stay signed in on this device";

  keepRow.append(checkbox, keepLabel);

  const keepHint = document.createElement("p");
  keepHint.textContent =
    "When off, closing the tab or app signs you out. When on, this device stays signed in until you choose Sign out.";

  const keepWrapper = document.createElement("div");
  keepWrapper.append(keepRow, keepHint);

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = busy ? "Signing in…" : "Sign in with Google";
  button.disabled = busy;
  button.addEventListener("click", () => onSignIn(checkbox.checked));

  section.append(heading, body, keepWrapper, button);

  if (errorMessage !== "") {
    const banner = document.createElement("p");
    banner.className = "banner banner-error";
    banner.setAttribute("role", "alert");
    banner.textContent = errorMessage;
    section.append(banner);
  }

  return section;
}
