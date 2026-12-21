/**
 * The Events pane's update-approval card ("App on this device").
 *
 * A thin DOM view over the tested action runner: the runner owns the feed fetch, attempt token,
 * busy flags and guarded device copy; this module only maps the bound device/state to the card
 * vocabulary and wires the buttons. No markup sinks, no persistence, no body logging.
 */
import { approveUpdate, cancelUpdate, getDevice } from "../../data/devices.js";
import { updateFeedCache } from "../../data/updateFeed.js";
import { computeDeviceOnlineStatus } from "../../domain/freshness.js";
import {
  CANCEL_UPDATE_LABEL,
  UPDATE_ACTION_FAILED_TEXT,
  computeDeviceUpdateUi,
  createUpdateActionRunner,
} from "../../domain/update.js";

export function createUpdateCard(context, options = {}) {
  const { nowMillis = () => Date.now() } = options;
  const device = context.device;

  const root = document.createElement("section");
  root.className = "state-card update-card";

  function render() {
    const state = runner.state();
    const online =
      context.threshold === null
        ? null
        : computeDeviceOnlineStatus(device.lastSeenAt, nowMillis(), context.threshold);
    const model = computeDeviceUpdateUi({
      installedVersion: device.appVersionName,
      installedCode: device.appVersionCode,
      feed: state.feed,
      approvedCode: device.updateApprovedVersionCode,
      state: device.updateState,
      detail: device.updateStateDetail,
      online,
      approvedAt: device.updateApprovedAt,
      stateAt: device.updateStateAt,
      requestPending: state.requestPending,
    });

    root.replaceChildren();

    const title = document.createElement("h4");
    title.textContent = "App on this device";
    root.append(title);

    if (model === null) {
      const note = document.createElement("p");
      note.textContent = "This device's app can't be updated remotely yet";
      root.append(note);
      return;
    }

    const version = document.createElement("p");
    version.className = "update-version";
    version.textContent = model.installedVersion;
    const stateText = document.createElement("p");
    stateText.className = "device-meta update-state";
    stateText.textContent = model.stateText;
    root.append(version, stateText);

    if (model.actionLabel !== null || model.secondaryActionLabel !== null) {
      const actions = document.createElement("div");
      actions.className = "update-actions";

      if (model.actionLabel !== null) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = model.actionLabel;
        const triggersCancel = model.actionLabel === CANCEL_UPDATE_LABEL;
        button.disabled = !model.actionEnabled || (triggersCancel && state.cancelBusy);
        button.addEventListener("click", () => {
          if (triggersCancel) runner.cancel();
          else runner.approve();
        });
        actions.append(button);
      }

      if (model.secondaryActionLabel !== null) {
        const secondary = document.createElement("button");
        secondary.type = "button";
        secondary.className = "secondary";
        secondary.textContent = model.secondaryActionLabel;
        secondary.disabled = state.cancelBusy;
        secondary.addEventListener("click", () => runner.cancel());
        actions.append(secondary);
      }

      root.append(actions);
    }

    if (state.actionFailed) {
      const failure = document.createElement("p");
      failure.className = "update-failure";
      failure.setAttribute("role", "alert");
      failure.textContent = UPDATE_ACTION_FAILED_TEXT;
      root.append(failure);
    }
  }

  const runner = createUpdateActionRunner({
    feedCache: updateFeedCache,
    approveUpdate,
    cancelUpdate,
    getDevice,
    device,
    onChange: () => render(),
  });

  render();
  void runner.refreshFeed();
  return root;
}
