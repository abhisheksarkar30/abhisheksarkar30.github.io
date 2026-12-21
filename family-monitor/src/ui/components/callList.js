import { formatEventTimestamp } from "../../domain/format.js";
import { empty } from "./empty.js";

/**
 * The shared per-call dialog list (Dashboard day-detail contact dialog and Frequent Callers).
 * Renders the supplied order newest-first; callers own filtering/sorting.
 */
export function renderCallList(calls, context, formatDuration, emptyMessage = null) {
  const list = document.createElement("ul");
  list.className = "dialog-records";

  for (const call of calls) {
    const item = document.createElement("li");

    const when = document.createElement("p");
    when.textContent = `${formatEventTimestamp(call.callTime, { locale: "en-US", timeZone: context.zone })} — ${call.direction}`;

    const detail = document.createElement("p");
    detail.textContent = `Duration ${formatDuration(call.durationSec)}`;

    item.append(when, detail);
    list.append(item);
  }

  if (calls.length === 0 && emptyMessage !== null) {
    list.append(empty(emptyMessage));
  }

  return list;
}
