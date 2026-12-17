/**
 * Settle a render promise into a host, and render an **error state** if it rejects.
 *
 * `main.js`'s `safeRender` is the app's only **top-level render** `try`/`catch`, and it only sees
 * synchronous throws. Every route render, pane render and list load is a promise, so without this a
 * thrown app bug becomes an unhandled rejection while the host keeps its previous sentence, or a
 * loading sentence, for ever — a fourth state §3.3 does not allow. The plan's wording is that an app
 * bug is "caught by the shell and rendered as an error state", which needs a rejection handler at
 * each of these boundaries. The same rule covers any other flow that writes a loading sentence into
 * a host or leaves a control disabled: those own a `try`/`catch`/`finally` in place, and
 * `wiring.test.mjs` pins the **rule** by that behaviour rather than by naming each call site.
 *
 * A promise that renders into the host itself resolves to `undefined` and is left alone; one that
 * returns a node has it placed (replacing the host's children, or the host itself with
 * `replace: true`).
 */
import { banner } from "./banners.js";

export function settleRender(host, promise, { replace = false, message, onRetry } = {}) {
  const show = (node) => {
    if (replace) host.replaceWith(node);
    else host.replaceChildren(node);
  };

  promise.then(
    (node) => {
      if (node !== undefined) show(node);
    },
    (error) => {
      show(banner({ kind: "error", message: describeRenderFailure(error, message), onRetry }));
    },
  );
}

/** The sentence for a thrown render bug: the app's own words, and never a bare stack. */
export function describeRenderFailure(error, message) {
  const fallback =
    typeof message === "string" && message !== "" ? message : "This view could not be rendered.";
  const detail = error instanceof Error && typeof error.message === "string" ? error.message : "";
  return detail === "" ? fallback : `${fallback} (${detail})`;
}
