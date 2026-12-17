/**
 * A plain table. Every cell is `textContent` — a `contactName` or `address` is child-captured free
 * text and must never be parsed as markup.
 */
export function table({ columns, rows }) {
  const element = document.createElement("table");
  element.className = "data-table";

  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const column of columns) {
    const cell = document.createElement("th");
    cell.textContent = column;
    headRow.append(cell);
  }
  head.append(headRow);
  element.append(head);

  const body = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const value of row) {
      const td = document.createElement("td");
      td.textContent = value === null || value === undefined ? "" : String(value);
      tr.append(td);
    }
    body.append(tr);
  }
  element.append(body);

  const wrapper = document.createElement("div");
  wrapper.className = "table-scroll";
  wrapper.append(element);
  return wrapper;
}
