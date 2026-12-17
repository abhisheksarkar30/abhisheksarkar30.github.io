/**
 * The error banner every pane uses for `listState(...).kind === "error"`.
 *
 * Message text is `textContent`: it can carry a server message, never markup.
 */
export function banner({ kind = "error", message, onRetry }) {
  const box = document.createElement("div");
  box.className = `banner banner-${kind}`;
  box.setAttribute("role", kind === "error" ? "alert" : "status");

  const text = document.createElement("p");
  text.textContent = message === "" || message === undefined ? "Something went wrong." : message;
  box.append(text);

  if (typeof onRetry === "function") {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => onRetry());
    box.append(retry);
  }

  return box;
}
