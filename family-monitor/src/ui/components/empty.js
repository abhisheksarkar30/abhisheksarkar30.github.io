/**
 * The only way a pane says "there is nothing here". A pane may not construct its own empty state,
 * because the empty state is exactly what a failed read must never render as.
 */
export function empty(message) {
  const paragraph = document.createElement("p");
  paragraph.className = "empty";
  paragraph.textContent = message;
  return paragraph;
}
