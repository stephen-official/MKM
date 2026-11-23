import { useState } from "react";
import { Check, Upload, X } from "lucide-react";
import { Button, DataTable, DateField, Field, Select } from "../../components/ui/index.jsx";
import TableExport from "../../components/TableExport.jsx";
import { StatusWords } from "../../components/StatusWords.jsx";
import { PriceImportDialog } from "./PriceImportDialog.jsx";
import { ORDER_EXPORT_WORDS, businessDay, dayLabel, orderExportRows, rupees } from "./purchasing.js";

const idOf = (ref) => String(ref?._id || ref || "");

/**
 * Purchasing › one order (Anand, 2026-11-20): a supplier for every item, and the round Export button (the Stock screen's popup)
 * to make the file: All, By Supplier (the sheet to send it: item, quantity, delivery address, deliver by = one day
 * before needed-by, so it reaches the campus in time) or By Kitchen, as Excel or PDF.
 * `chosen` is { productId: supplierId }; each choice saves at once (OrderDialog), as does Mark as bought. No invoice number or expiry here.
 * `deliverBy` ("2026-11-26") starts on the day before needed-by; the admin can change it, and the sheets use it.
 */
const NEW = "__new";

/** A supplier typed in by name (Anand, 2026-11-20): ✓ creates it (licence added later) and picks it for the item; ✕ goes back. */
function NewSupplier({ itemName, busy, onSave, onCancel }) {
  const [text, setText] = useState("");
  const ready = text.trim().length > 0 && !busy;
  return (
    <form className="po-new-supplier" onSubmit={(e) => { e.preventDefault(); if (ready) onSave(text.trim()); }}>
      <input type="text" autoFocus maxLength={120} value={text} placeholder="New supplier's name" aria-label={`New supplier for ${itemName}`}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }} />
      <span className="po-new-supplier__icons">
        <Button type="button" variant="ghost" className="icon-tip icon-tip--up icon-accent--no" aria-label="Cancel" data-tip="Cancel" disabled={busy} onClick={onCancel}><X size={16} aria-hidden="true" /></Button>
        <Button type="submit" variant="ghost" className="icon-tip icon-tip--up icon-accent--ok" aria-label="Add supplier" data-tip="Add supplier" disabled={!ready}><Check size={16} aria-hidden="true" /></Button>
      </span>
    </form>
  );
}

export function SupplierSheets({ order, name, items, chosen, onChoose, onNewSupplier, suppliers, address, busy, deliverBy: deliverDay, onDeliverBy,
  pricing = false, prices = {}, priceTotal = 0, canPrice = false, onPriceChange, onPriceCommit, onImportPrices }) {
  const [importing, setImporting] = useState(false); // Import prices popup (Bought, super admin)
  const [typingFor, setTypingFor] = useState(""); // the item whose supplier is being typed in
  const missing = Object.values(chosen).filter((supplierId) => !supplierId).length;
  const noLicence = suppliers.filter((supplier) => !supplier.fssaiLicence && Object.values(chosen).includes(supplier._id)).map((supplier) => supplier.name);
  const deliverBy = dayLabel(deliverDay);
  const neededDay = dayLabel(businessDay(order.neededBy));
  const afterNeeded = Boolean(deliverDay && order.neededBy && deliverDay >= businessDay(order.neededBy));
  const supplierBoxes = suppliers.filter((supplier) => Object.values(chosen).includes(supplier._id));
  const kitchenBoxes = (order.contributions || []).filter((share) => (share.items || []).some((line) => !line.rejectedAt))
    .map((share) => ({ value: idOf(share.godownId), label: share.godownId?.name || "Kitchen" })).sort((a, b) => a.label.localeCompare(b.label));

  const [view, setView] = useState("all");
  const [supplierPick, setSupplierPick] = useState("");
  const [kitchenPick, setKitchenPick] = useState("");
  const supplierId = supplierBoxes.some((s) => s._id === supplierPick) ? supplierPick : supplierBoxes[0]?._id || "";
  const godownId = kitchenBoxes.some((k) => k.value === kitchenPick) ? kitchenPick : kitchenBoxes[0]?.value || "";
  const supplierName = supplierBoxes.find((s) => s._id === supplierId)?.name || "";
  const kitchenName = kitchenBoxes.find((k) => k.value === godownId)?.label || "";

  // Bought orders carry prices, always per base unit (Anand, 2026-11-20): bags count in kg there, in the file too.
  const rows = orderExportRows(order, chosen, suppliers, { view, supplierId, godownId, baseUnits: pricing });
  // One row per item in its base unit, rejected lines left out (allItems would count them).
  const tableRows = orderExportRows(order, chosen, suppliers, { baseUnits: true })
    .map((row) => ({ id: row.productId, key: row.productId, name: row.item, unit: row.unit, total: `${Number(row.qty).toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${row.unit}`.trim() }));
  const col = {
    kitchen: { label: "Kitchen", value: (row) => row.kitchen },
    supplier: { label: "Supplier", value: (row) => row.supplier },
    item: { label: "Item", value: (row) => row.item },
    qty: { label: "Qty", value: (row) => row.qty, type: "number" },
    unit: { label: "Unit", value: (row) => row.unit },
    address: { label: "Delivery address", value: () => address || "" },
    deliverBy: { label: "Deliver by", value: () => deliverBy },
    price: { label: "Price (₹ per unit)", value: (row) => (Number(prices[row.productId]) > 0 ? Number(prices[row.productId]) : ""), type: "money" },
  };
  const priced = (list) => (pricing ? list.flatMap((c) => (c === col.unit ? [c, col.price] : [c])) : list);
  const columns = priced(view === "supplier" ? [col.supplier, col.item, col.qty, col.unit, col.address, col.deliverBy]
    : view === "kitchen" ? [col.kitchen, col.item, col.qty, col.unit, col.supplier]
      : [col.item, col.qty, col.unit, col.supplier, col.address, col.deliverBy]);
  const counts = { all: orderExportRows(order, chosen, suppliers, { baseUnits: pricing }).length, supplier: supplierBoxes.length, kitchen: kitchenBoxes.length };
  const filters = [
    { label: "Order", value: name },
    { label: "Show", value: ORDER_EXPORT_WORDS.find((word) => word.value === view)?.label },
    { label: "Supplier", value: view === "supplier" ? supplierName : "" },
    { label: "Kitchen", value: view === "kitchen" ? kitchenName : "" },
  ];
  const fileName = view === "supplier" && supplierName ? `${supplierName} order` : view === "kitchen" && kitchenName ? `${kitchenName} order` : "Purchase order";

  return (
    <section className="po-section po-suppliers" aria-label="Suppliers">
      <div className="po-suppliers__head">
        <h3>Suppliers</h3>
        <span className="po-suppliers__icons">
          {pricing && canPrice && (
            <Button variant="ghost" className="icon-tip plan-icon plan-icon--edit" aria-label="Import prices" data-tip="Import prices" disabled={busy} onClick={() => setImporting(true)}>
              <Upload size={18} aria-hidden="true" />
            </Button>
          )}
          <TableExport iconOnly hideFilters className="plan-icon plan-icon--edit" name="Purchase order" fileName={fileName} columns={columns} rows={rows} filters={filters} disabled={items.length === 0}>
            <section className="po-export" aria-label="What to export">
              <StatusWords label="What to export" tabs={ORDER_EXPORT_WORDS.map((word) => ({ ...word, count: counts[word.value] }))} value={view} onChange={setView} />
              {view === "supplier" && (supplierBoxes.length === 0
                ? <p className="table-export__hint">No supplier is chosen for any item yet. Choose them in the Suppliers table first.</p>
                : (
                  <Field label="Supplier">
                    <Select value={supplierId} aria-label="Supplier" onChange={(e) => setSupplierPick(e.target.value)}>
                      {supplierBoxes.map((supplier) => <option key={supplier._id} value={supplier._id}>{supplier.name}</option>)}
                    </Select>
                  </Field>
                ))}
              {view === "kitchen" && (
                <Field label="Kitchen">
                  <Select value={godownId} aria-label="Kitchen" onChange={(e) => setKitchenPick(e.target.value)}>
                    {kitchenBoxes.map((kitchen) => <option key={kitchen.value} value={kitchen.value}>{kitchen.label}</option>)}
                  </Select>
                </Field>
              )}
            </section>
          </TableExport>
        </span>
      </div>
      <div className="po-deliver">
        <Field label="Deliver by">
          <DateField aria-label="Deliver by" value={deliverDay || ""} disabled={busy} portalId="po-date-portal" onChange={(e) => onDeliverBy(e.target.value)} />
        </Field>
        <p className={afterNeeded ? "pl-error" : "po-hint"}>
          {afterNeeded ? `This is not before the needed-by day (${neededDay}).` : neededDay ? `Needed by ${neededDay}. The day before is filled in; change it if you need to.` : "Choose the day the suppliers must deliver."}
        </p>
      </div>
      {importing && <PriceImportDialog order={order} current={prices} onApply={onImportPrices} onClose={() => setImporting(false)} />}
      <DataTable cards className="table--compact levels-table po-suppliers__grid">
        <thead><tr><th scope="col">Item</th><th scope="col">Qty</th>{pricing && <th scope="col">Price</th>}<th scope="col">Supplier</th></tr></thead>
        <tbody>
          {tableRows.map((item) => (
            <tr key={item.key}>
              <td><strong>{item.name}</strong></td>
              <td className="po-suppliers__qty">{item.total}</td>
              {pricing && (
                <td>
                  <label className="po-price">
                    <span aria-hidden="true">₹</span>
                    <input type="number" inputMode="decimal" min="0" step="0.01" value={prices[item.key] ?? ""} disabled={busy || !canPrice}
                      aria-label={`Price of ${item.name} per ${item.unit || "unit"}`} placeholder="0"
                      onChange={(e) => onPriceChange(item.key, e.target.value)} onBlur={() => onPriceCommit(item.key)}
                      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
                    <small>/ {item.unit || "unit"}</small>
                  </label>
                </td>
              )}
              <td>
                {typingFor === item.id ? (
                  <NewSupplier itemName={item.name} busy={busy} onCancel={() => setTypingFor("")}
                    onSave={async (text) => { if (await onNewSupplier(item.id, text)) setTypingFor(""); }} />
                ) : (
                  <Select value={chosen[item.id] || ""} placeholder="Choose a supplier" aria-label={`Supplier for ${item.name}`} disabled={busy}
                    onChange={(e) => (e.target.value === NEW ? setTypingFor(item.id) : onChoose(item.id, e.target.value))}>
                    <option value="">Choose a supplier</option>
                    {suppliers.map((supplier) => <option key={supplier._id} value={supplier._id}>{supplier.name}</option>)}
                    <option value={NEW}>+ New supplier</option>
                  </Select>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      {pricing && (
        <p className="po-price-total">
          <span>Total</span> <strong>{rupees(priceTotal) || "₹0"}</strong>
          <small>{canPrice ? "Each box starts on the last price in Master data. Change any that differ, then approve the prices." : "Only the super admin changes and approves prices."}</small>
        </p>
      )}
      {noLicence.length > 0 && (
        <p className="pl-error po-suppliers__licence">
          No FSSAI licence yet for {noLicence.join(", ")}. Add it under Master data › Suppliers: kitchens see it on what they receive.
        </p>
      )}
      <p className="po-hint">
        {missing > 0 ? `${missing} ${missing === 1 ? "item has" : "items have"} no supplier yet. ` : ""}
        Export a supplier&apos;s sheet with the round download button. It asks for delivery to {address || "no address yet (add it under Settings › Office contact)"}
        {deliverBy ? ` by ${deliverBy}.` : "."}
      </p>
    </section>
  );
}
