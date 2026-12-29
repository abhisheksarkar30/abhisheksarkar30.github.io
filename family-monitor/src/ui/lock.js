/**
 * The app-lock screen: a gate above every route while the signed-in session is locked.
 *
 * It renders the pure `lockScreenModel` with safe DOM creation and `textContent` only; it performs
 * no storage, crypto or Firebase access and simply calls back into `main.js`.
 */

/**
 * @param {{
 *   model: object,
 *   busy?: boolean,
 *   onUnlock: (pin: string) => void,
 *   onBiometric: () => void,
 *   onReset: () => void,
 * }} options
 */
export function renderLock({
  model,
  busy = false,
  onUnlock,
  onBiometric,
  onReset,
}) {
  const section = document.createElement("section");
  section.className = "route lock-screen";

  const heading = document.createElement("h2");
  heading.textContent = model.heading;
  section.append(heading);

  if (model.hint !== "") {
    const hint = document.createElement("p");
    hint.textContent = model.hint;
    section.append(hint);
  }

  if (model.showPinForm === true) {
    const form = document.createElement("form");
    form.noValidate = true;

    const label = document.createElement("label");
    label.htmlFor = "app-lock-pin";
    label.textContent = model.pinLabel;

    const input = document.createElement("input");
    input.id = "app-lock-pin";
    input.type = "password";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.pattern = "[0-9]*";
    input.maxLength = 12;

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = busy === true ? "Unlocking…" : "Unlock";
    submit.disabled = model.pinDisabled === true || busy === true;

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      onUnlock(input.value);
    });

    form.append(label, input, submit);
    section.append(form);
  }

  if (model.lockoutText !== "") {
    const lockout = document.createElement("p");
    lockout.setAttribute("role", "status");
    lockout.textContent = model.lockoutText;
    section.append(lockout);
  }

  if (model.errorText !== "") {
    const error = document.createElement("p");
    error.className = "banner banner-error";
    error.setAttribute("role", "alert");
    error.textContent = model.errorText;
    section.append(error);
  }

  if (model.showBiometric === true) {
    const biometric = document.createElement("button");
    biometric.type = "button";
    biometric.textContent = model.biometricLabel;
    biometric.disabled = busy === true;
    biometric.addEventListener("click", () => onBiometric());
    section.append(biometric);
  }

  if (model.resetLabel !== "") {
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = model.resetLabel;
    reset.disabled = busy === true;
    reset.addEventListener("click", () => onReset());
    section.append(reset);
  }

  return section;
}
