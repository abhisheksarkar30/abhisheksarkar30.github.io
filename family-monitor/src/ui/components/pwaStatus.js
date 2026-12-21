/**
 * App-wide PWA status banners: offline notice and update-available action.
 *
 * All text is set with `textContent`; the component takes the pure model from `domain/pwa.js` and
 * never touches child-captured data.
 */
import { pwaStatusModel } from "../../domain/pwa.js";

export function createPwaStatus({ onApplyUpdate = () => {} } = {}) {
  const element = document.createElement("div");
  element.className = "pwa-status";

  const offlineBanner = document.createElement("div");
  offlineBanner.className = "banner banner-info pwa-offline";
  offlineBanner.setAttribute("role", "status");
  offlineBanner.hidden = true;
  const offlineText = document.createElement("p");
  offlineBanner.append(offlineText);

  const updateBanner = document.createElement("div");
  updateBanner.className = "banner banner-info pwa-update";
  updateBanner.setAttribute("role", "status");
  updateBanner.hidden = true;
  const updateText = document.createElement("p");
  const updateButton = document.createElement("button");
  updateButton.type = "button";
  updateButton.addEventListener("click", () => onApplyUpdate());
  const updateError = document.createElement("p");
  updateError.className = "pwa-update-error";
  updateBanner.append(updateText, updateButton, updateError);

  element.append(offlineBanner, updateBanner);

  function setState(state) {
    const model = pwaStatusModel(state);
    offlineBanner.hidden = !model.offline.visible;
    offlineText.textContent = model.offline.text;

    updateBanner.hidden = !model.update.visible;
    updateText.textContent = model.update.text;
    updateButton.textContent = model.update.actionLabel;
    updateButton.disabled = model.update.actionDisabled;
    updateError.textContent = model.update.error;
    updateError.hidden = model.update.error === "";
  }

  return { element, setState };
}
