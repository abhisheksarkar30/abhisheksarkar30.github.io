/**
 * Reset the visible pane viewport to the top: the bounded `.detail-pane` when scrollable panes
 * are on, otherwise scroll the pane section into view when the page scrolls.
 */
export function resetPaneScroll(section) {
  if (document.documentElement.dataset.scrollablePanes === "true") {
    section.closest(".detail-pane").scrollTop = 0;
  } else {
    section.scrollIntoView({ block: "start" });
  }
}
