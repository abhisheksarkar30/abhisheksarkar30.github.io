/**
 * A native `<dialog>` with one close action, appended to `<body>` and removed on close so a pane
 * re-render cannot leave a stale dialog behind.
 */
export function openDialog({ title, children }) {
  const dialog = document.createElement("dialog");
  dialog.className = "detail-dialog";

  const heading = document.createElement("h2");
  heading.textContent = title;

  const body = document.createElement("div");
  body.className = "detail-dialog-body";
  if (children !== null && children !== undefined) body.append(children);

  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  close.addEventListener("click", () => {
    dialog.close();
  });

  dialog.addEventListener("close", () => {
    dialog.remove();
  });

  dialog.append(heading, body, close);
  document.body.append(dialog);
  dialog.showModal();

  return dialog;
}
