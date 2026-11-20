// Pure rules behind Stock › Levels › Import (Anand, 2026-11-20): read back the Excel file Stock › Levels › Export made, after the
// admin has typed in what they counted, and work out what would change. The server applies it (POST /procurement/stock-counts).
//
// The file has a few intro lines, then a header row. Two shapes are understood, the two Export makes:
//   one kitchen   Godown | Item | … | Current Qty | …        (Current Qty holds the count)
//   all kitchens  Product | Category | Unit | <kitchen> … | Combined   (each kitchen column holds that kitchen's count)
// A blank cell means "not counted" and is skipped. Names are matched without caring about case or extra spaces.

const clean = (text) => String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const idOf = (ref) => String(ref?._id || ref || "");
const round = (value) => Math.round(value * 1e6) / 1e6;
const blank = (cell) => cell === null || cell === undefined || String(cell).trim() === "";
const numberOf = (cell) => {
  if (typeof cell === "number") return cell;
  const text = String(cell).trim().replace(/,/g, "");
  return text === "" ? Number.NaN : Number(text);
};

/** Index of the header row: the first row that names the item column and a quantity column of either shape. */
const findHeader = (matrix) => matrix.findIndex((row) => {
  const cells = (row || []).map(clean);
  return (cells.includes("item") && cells.includes("current qty")) || (cells.includes("product") && cells.includes("combined"));
});

/**
 * `matrix`: the sheet as rows of cells. `stocks`: today's stock rows (godownId and stockItemId populated with names).
 * Returns { changes: [{ godownId, stockItemId, product, kitchen, unit, before, counted, change }], unchanged, problems: [text] }.
 * A file it cannot read at all gives one problem and no changes.
 */
export const readCountSheet = (matrix = [], stocks = []) => {
  const headerIndex = findHeader(matrix);
  if (headerIndex < 0) {
    return { changes: [], unchanged: 0, problems: ["This is not a Stock levels export. Export the list as Excel, type your counts in it, and choose that file."] };
  }
  const header = matrix[headerIndex].map(clean);
  const byKey = new Map(stocks.map((row) => [`${clean(row.godownId?.name)}|${clean(row.stockItemId?.name)}`, row]));
  const changes = [];
  const problems = [];
  let unchanged = 0;
  const seen = new Set();

  const take = (line, kitchenName, productName, cell) => {
    if (blank(cell)) return;
    const where = `Line ${line}: ${productName || "?"}${kitchenName ? ` at ${kitchenName}` : ""}`;
    const row = byKey.get(`${clean(kitchenName)}|${clean(productName)}`);
    if (!row) { problems.push(`${where}: not in today's stock list, so it was skipped.`); return; }
    const counted = numberOf(cell);
    if (!Number.isFinite(counted) || counted < 0) { problems.push(`${where}: “${cell}” is not an amount of 0 or more.`); return; }
    const key = `${idOf(row.godownId)}:${idOf(row.stockItemId)}`;
    if (seen.has(key)) { problems.push(`${where}: appears more than once; only the first is used.`); return; }
    seen.add(key);
    const before = Number(row.qtyBaseUnit || 0);
    const change = round(counted - before);
    if (change === 0) { unchanged += 1; return; }
    changes.push({
      godownId: idOf(row.godownId), stockItemId: idOf(row.stockItemId), product: row.stockItemId?.name || productName,
      kitchen: row.godownId?.name || kitchenName, unit: row.stockItemId?.unitId?.symbol || "", before, counted: round(counted), change,
    });
  };

  const body = matrix.slice(headerIndex + 1);
  if (header.includes("current qty")) {
    const [kitchenAt, itemAt, qtyAt] = [header.indexOf("godown"), header.indexOf("item"), header.indexOf("current qty")];
    body.forEach((cells, index) => {
      if (!cells || cells.every(blank)) return;
      take(headerIndex + index + 2, kitchenAt >= 0 ? cells[kitchenAt] : "", cells[itemAt], cells[qtyAt]);
    });
  } else {
    const productAt = header.indexOf("product");
    const skip = new Set(["product", "category", "unit", "combined", ""]);
    const kitchenColumns = matrix[headerIndex].map((name, at) => ({ name: String(name ?? "").trim(), at })).filter((column) => !skip.has(clean(column.name)));
    body.forEach((cells, index) => {
      if (!cells || cells.every(blank)) return;
      kitchenColumns.forEach((column) => take(headerIndex + index + 2, column.name, cells[productAt], cells[column.at]));
    });
  }
  changes.sort((a, b) => a.product.localeCompare(b.product) || a.kitchen.localeCompare(b.kitchen));
  return { changes, unchanged, problems };
};
