import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Archive, ArchiveRestore, Check, Loader2, Plus, Search, X } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Button, EmptyState, ErrorState, Field, Modal, PageHeader } from "../../components/ui/index.jsx";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import { StatusWords } from "../../components/StatusWords.jsx";
import TableExport from "../../components/TableExport.jsx";
import { emptySupplierForm, formFromSupplier, formatLicence, payloadFromSupplierForm, validateSupplierForm } from "./suppliers.js";
import "../products/products.css";
import "./suppliers.css";

const STATUS_WORDS = [
  { value: "active", label: "Active", tone: "green" },
  { value: "archived", label: "Archived", tone: "grey" },
  { value: "all", label: "All", tone: "blue" },
];
const EXPORT_COLUMNS = [
  { label: "Name", value: (s) => s.name },
  { label: "FSSAI licence", value: (s) => formatLicence(s.fssaiLicence) },
  { label: "Phone", value: (s) => s.phone || "" },
  { label: "Status", value: (s) => (s.active ? "Active" : "Archived") },
];
const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;

/**
 * Master data › Suppliers in the Product requests look (Anand, 2026-11-18): status words in the heading (kept in the address as
 * ?status=), Export and Add supplier as round icons, a search box and cards; tapping a card opens Edit. Kitchens see the
 * supplier's name and FSSAI licence on every delivery they receive.
 */
export function SuppliersPage() {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const [params, setParams] = useSearchParams();
  const [suppliers, setSuppliers] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null); // null | { supplier: null | {...}, form }
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get("/suppliers", { params: { status: "all" } })
    .then((res) => { setSuppliers(res.data || []); setLoadError(""); })
    .catch((error) => setLoadError(errorMessage(error, "Could not load the suppliers."))), []);
  useEffect(() => { load(); }, [load]);

  const status = STATUS_WORDS.some((word) => word.value === params.get("status")) ? params.get("status") : "active";
  const setStatus = (next) => setParams((previous) => {
    const updated = new URLSearchParams(previous);
    if (next === "active") updated.delete("status"); else updated.set("status", next);
    return updated;
  }, { replace: true });
  const all = suppliers || [];
  const counts = { active: all.filter((s) => s.active).length, archived: all.filter((s) => !s.active).length, all: all.length };
  const needle = search.trim().toLowerCase();
  const list = all
    .filter((s) => status === "all" || (status === "active") === Boolean(s.active))
    .filter((s) => !needle || [s.name, s.fssaiLicence, formatLicence(s.fssaiLicence), s.phone].some((text) => String(text || "").toLowerCase().includes(needle)))
    .sort((a, b) => a.name.localeCompare(b.name));

  const open = (supplier = null) => { setErrors({}); setEditing({ supplier, form: supplier ? formFromSupplier(supplier) : emptySupplierForm() }); };
  const set = (change) => setEditing((previous) => ({ ...previous, form: { ...previous.form, ...change } }));

  const save = async (event) => {
    event?.preventDefault();
    if (busy) return;
    const found = validateSupplierForm(editing.form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const body = payloadFromSupplierForm(editing.form);
      if (editing.supplier) await api.put(`/suppliers/${editing.supplier._id}`, body);
      else await api.post("/suppliers", body);
      showToast(editing.supplier ? "Supplier updated" : "Supplier added", "success");
      setEditing(null);
      await load();
    } catch (error) {
      if (error?.response?.data?.code === "DUPLICATE_NAME") setErrors({ name: errorMessage(error, "Another supplier has this name.") });
      else showToast(errorMessage(error, "Could not save the supplier."), "error");
    } finally {
      setBusy(false);
    }
  };

  /** Archive or bring back, after a popup that says what it means. Uses the saved details, not unsaved edits. */
  const setActive = async (supplier, active) => {
    const ok = await confirm(active ? {
      title: `Bring back ${supplier.name}?`,
      message: "It can be chosen again when placing an order.",
      confirmLabel: "Bring back", confirmIcon: ArchiveRestore,
    } : {
      title: `Archive ${supplier.name}?`,
      message: "It can no longer be chosen for new orders. Orders already placed with it keep its name and FSSAI licence, and you can bring it back at any time.",
      confirmLabel: "Archive", confirmIcon: Archive, variant: "danger",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.put(`/suppliers/${supplier._id}`, payloadFromSupplierForm({ ...formFromSupplier(supplier), active }));
      showToast(active ? "Supplier brought back" : "Supplier archived", "success");
      setEditing(null);
      await load();
    } catch (error) {
      showToast(errorMessage(error, "Could not change the supplier."), "error");
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (suppliers === null && !loadError) body = <div className="kg-glass products-loading" role="status"><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Loading suppliers…</div>;
  else if (loadError && !all.length) body = <ErrorState message={loadError} onRetry={load} />;
  else if (list.length === 0) {
    body = (
      <EmptyState className="kg-glass products-empty" title={all.length === 0 ? "No suppliers yet" : needle ? `No suppliers match “${search.trim()}”` : "Nothing here"}>
        {all.length === 0 ? "Add the vendors you buy from, with their FSSAI licence numbers." : needle ? "Try a different name, licence or phone." : "No suppliers have this status."}
      </EmptyState>
    );
  } else {
    body = (
      <ul className="product-requests" aria-label="Suppliers">
        {list.map((supplier) => (
          <li key={supplier._id} className={`kg-glass product-request supplier-card${supplier.active ? "" : " supplier-card--archived"}`}
            role="button" tabIndex={0} aria-label={`Edit ${supplier.name}`} onClick={() => open(supplier)}
            onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(supplier); } }}>
            <div>
              <p className={`supplier-card__word products-status__tab--${supplier.active ? "green" : "grey"}`}>{supplier.active ? "Active" : "Archived"}</p>
              <strong>{supplier.name}</strong>
              <p>FSSAI licence {formatLicence(supplier.fssaiLicence)}</p>
              <p>{supplier.phone ? `Phone ${supplier.phone}` : "No phone"}</p>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="products-shell">
      <PageHeader title="Suppliers" subtitle="Who the central store buys from. Kitchens see the supplier's name and FSSAI licence on every delivery."
        actions={(
          <>
            <TableExport iconOnly name="Suppliers" columns={EXPORT_COLUMNS} rows={list} disabled={list.length === 0}
              filters={[{ label: "Show", value: status === "all" ? "" : status }, { label: "Search", value: search.trim() }]} />
            <Button className="icon-tip" aria-label="Add supplier" data-tip="Add supplier" onClick={() => open()}><Plus size={20} aria-hidden="true" /></Button>
          </>
        )}>
        <StatusWords label="Filter by status" tabs={STATUS_WORDS.map((word) => ({ ...word, count: suppliers ? counts[word.value] : undefined }))} value={status} onChange={setStatus} />
      </PageHeader>

      <div className="products-page">
        <label className="ks-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search suppliers" placeholder="Name, licence or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
          {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={16} aria-hidden="true" /></button>}
        </label>
        <p className="products-results" aria-live="polite"><strong>{list.length}</strong> {list.length === 1 ? "supplier" : "suppliers"}{needle ? ` matching “${search.trim()}”` : ""}</p>
        {body}
      </div>

      {editing && (
        <Modal closeButton="right" title={editing.supplier ? `Edit ${editing.supplier.name}` : "Add supplier"} onClose={() => !busy && setEditing(null)} actions={(
          <>
            {editing.supplier && (editing.supplier.active ? (
              <Button variant="danger" className="icon-tip icon-tip--up product-form__archive" aria-label="Archive" data-tip="Archive" disabled={busy} onClick={() => setActive(editing.supplier, false)}><Archive size={18} aria-hidden="true" /></Button>
            ) : (
              <Button variant="ghost" className="icon-tip icon-tip--up product-form__archive" aria-label="Bring back" data-tip="Bring back" disabled={busy} onClick={() => setActive(editing.supplier, true)}><ArchiveRestore size={18} aria-hidden="true" /></Button>
            ))}
            <Button variant="ghost" className="icon-tip icon-tip--up" aria-label="Cancel" data-tip="Cancel" disabled={busy} onClick={() => setEditing(null)}><X size={18} aria-hidden="true" /></Button>
            <Button type="submit" form="supplier-form" className="icon-tip icon-tip--up" aria-label={editing.supplier ? "Save" : "Add supplier"} data-tip={editing.supplier ? "Save" : "Add supplier"} disabled={busy}><Check size={18} aria-hidden="true" /></Button>
          </>
        )}>
          <form id="supplier-form" onSubmit={save} className="supplier-form">
            <Field label="Name">
              <input type="text" value={editing.form.name} maxLength={120} autoFocus onChange={(e) => set({ name: e.target.value })} aria-invalid={Boolean(errors.name) || undefined} />
              {errors.name && <small className="supplier-form__error">{errors.name}</small>}
            </Field>
            <Field label="FSSAI licence number (14 digits)">
              <input type="text" inputMode="numeric" value={editing.form.fssaiLicence} placeholder="1234 5678 9012 34" onChange={(e) => set({ fssaiLicence: e.target.value })} aria-invalid={Boolean(errors.fssaiLicence) || undefined} />
              {errors.fssaiLicence && <small className="supplier-form__error">{errors.fssaiLicence}</small>}
            </Field>
            <Field label="Phone (optional)">
              <input type="tel" value={editing.form.phone} maxLength={20} onChange={(e) => set({ phone: e.target.value })} />
            </Field>
            {editing.supplier && !editing.supplier.active && <p className="product-form__hint">Archived: it cannot be chosen for new orders. Bring it back with the button at the bottom left.</p>}
          </form>
        </Modal>
      )}
      {dialog}
    </div>
  );
}
