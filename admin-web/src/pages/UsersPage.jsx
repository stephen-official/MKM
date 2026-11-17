import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, Edit3, Loader2, Plus, Power, Shield, UserPlus, UserRound, Users } from "lucide-react";
import { api } from "../api.js";
import { Button, EmptyState, ErrorState, PageHeader } from "../components/ui/index.jsx";
import { ListToolbar } from "../components/ListToolbar.jsx";
import { useFocusRow, useListFilters } from "../components/useListFilters.js";
import { applyMulti, buildChips, facetOptions } from "../components/listFilters.js";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import TableExport from "../components/TableExport.jsx";
import { useToast } from "../useToast.js";
import { formatDateTime } from "../businessTime.js";
import { jwtSubject } from "../jwt.js";
import { isKitchenRole, isSuperAdmin } from "../roles.js";
import { WhatsAppIcon } from "./kitchens/WhatsAppIcon.jsx";
import { formatPhone, lastSeen, loginMessage, whatsappLink } from "./kitchens/kitchenUsers.js";
import { UserEditDialog } from "./users/UserEditDialog.jsx";
import { AddUserDialog } from "./users/AddUserDialog.jsx";
import { KitchenDetails } from "./kitchens/KitchenDetails.jsx";
import { AddKitchenDialog } from "./kitchens/AddKitchenDialog.jsx";
import { searchUsers, switchOffBlock } from "./users/usersList.js";
import "./InventorySetup.css";
import "./kitchens/kitchens.css";

const ROLE_LABEL = { super_admin: "Super-admin", admin: "Admin", user: "Kitchen staff" };
const STATUS_LABEL = { active: "Active", off: "Switched off" };
const ADMINS = "admins"; // the card for people who belong to no kitchen
const errorOf = (error, fallback) => error?.response?.data?.message || fallback;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const initial = (name) => String(name || "").trim().charAt(0).toUpperCase() || "?";
const statusOf = (u) => (u.active ? "active" : "off");
const EXPORT_COLUMNS = [
  { label: "Name", value: (u) => u.name },
  { label: "Login ID", value: (u) => u.email },
  { label: "WhatsApp", value: (u) => (u.phone ? formatPhone(u.phone) : "") },
  { label: "Role", value: (u) => ROLE_LABEL[u.role] || u.role },
  { label: "Kitchen", value: (u) => u.kitchenName || "" },
  { label: "Status", value: (u) => (u.active ? "Active" : "Switched off") },
  { label: "Last signed in", value: (u) => (u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "") },
  { label: "Updated", value: (u) => (u.updatedAt ? formatDateTime(u.updatedAt) : "") }
];

/* Users (super admin): every kitchen as a fold-out card holding its details (KitchenDetails: edit, logo, delete) and the people
   who sign in there; Admins sit in one card at the end. Add kitchen and Add user are at the top. Each person has a WhatsApp (sends
   sign-in details), a pencil (opens Edit) and a power button (switch off or on). Search and the Filters button (Kitchen, Role,
   Status) narrow the list and open the cards that match; they are kept in the address (?q=, ?kitchen=, ?role=, ?status=). */
export function UsersPage() {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const [params] = useSearchParams();
  const filters = useListFilters({ multi: ["kitchen", "role", "status"] });
  const [users, setUsers] = useState(null);
  const [kitchens, setKitchens] = useState([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(() => new Set());
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(null); // null = closed, otherwise the kitchen id to pre-pick ("" = none)
  const [addingKitchen, setAddingKitchen] = useState(false);
  const [busyId, setBusyId] = useState("");
  const latest = useRef(0);
  const selfId = jwtSubject(localStorage.getItem("accessToken"));

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const [people, places] = await Promise.all([api.get("/users", { params: { pageSize: "all" } }), api.get("/inventory/godowns")]);
      if (mine !== latest.current) return;
      setUsers(people.data.items || []);
      setKitchens(Array.isArray(places.data) ? places.data : []);
      setError("");
    } catch (e) {
      if (mine !== latest.current) return;
      setError(errorOf(e, "Could not load users."));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const kitchenOf = (u) => (isKitchenRole(u.role) ? u.godownId || "" : "");
  const kitchenName = (id) => kitchens.find((k) => String(k._id) === String(id))?.name || id;
  // The search narrows first; the Filters panel's options and counts come from what the search left.
  const searched = useMemo(() => searchUsers(users || [], filters.query), [users, filters.query]);
  const groups = useMemo(() => [
    { key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(searched, kitchenOf, kitchenName) },
    { key: "role", legend: "Role", chip: "", options: facetOptions(searched, (u) => u.role, (role) => ROLE_LABEL[role] || role) },
    { key: "status", legend: "Status", chip: "", options: facetOptions(searched, statusOf, (status) => STATUS_LABEL[status] || status) }
  ], [searched, kitchens]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => applyMulti(searched, filters.multi, { kitchen: kitchenOf, role: (u) => u.role, status: statusOf }), [searched, filters.multi]);
  const chips = buildChips({ groups, multi: filters.multi });
  const { focusRow } = useFocusRow(Boolean(users));

  // One card per kitchen, then Admins. While anything narrows the list only cards with a match show, and they are open.
  const cards = useMemo(() => {
    const forCard = (match) => list.filter(match);
    return [
      ...kitchens.map((k) => ({ id: String(k._id), kitchen: k, name: k.name, all: (users || []).filter((u) => isKitchenRole(u.role) && String(u.godownId || "") === String(k._id)), shown: forCard((u) => isKitchenRole(u.role) && String(u.godownId || "") === String(k._id)) })),
      { id: ADMINS, kitchen: null, name: "Admins", all: (users || []).filter((u) => !isKitchenRole(u.role)), shown: forCard((u) => !isKitchenRole(u.role)) }
    ].filter((card) => !filters.filtered || card.shown.length > 0);
  }, [users, kitchens, list, filters.filtered]);
  const toggle = (id) => setOpen((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const isOpen = (id) => filters.filtered || open.has(id) || params.get("focus") === id;

  const switchAccount = async (user) => {
    if (busyId) return;
    const turningOff = user.active;
    const ok = await confirm(turningOff
      ? { title: `Switch off ${user.name}?`, message: "They are signed out and cannot sign in until you switch them on again. Their records stay.", confirmLabel: "Switch off", variant: "danger" }
      : { title: `Switch on ${user.name}?`, message: "They can sign in again.", confirmLabel: "Switch on" });
    if (!ok) return;
    setBusyId(user._id);
    try {
      await api.patch(`/users/${user._id}`, { active: !user.active, expectedVersion: user.version, ...(isSuperAdmin(user.role) && !user.active ? { confirmSuperAdmin: true } : {}) });
      showToast(turningOff ? `${user.name} is switched off` : `${user.name} is switched on`, "success");
    } catch (e) {
      const body = e?.response?.data;
      showToast(body?.code === "VERSION_CONFLICT" ? "Someone else changed this account. The list has been reloaded." : errorOf(e, "That did not work. Try again."), "error");
    } finally {
      setBusyId("");
      load();
    }
  };

  const kitchenAdded = async (kitchen, { notes, users: added }) => {
    setAddingKitchen(false);
    const what = added ? `${kitchen.name} added with ${plural(added, "user", "users")}` : `${kitchen.name} added`;
    if (notes.length) showToast(`${what}, but ${notes.join("; ")}. You can finish this from its card.`, "error");
    else showToast(what, "success");
    await load();
    setOpen((previous) => new Set(previous).add(String(kitchen._id))); // open it, ready for the people who sign in there
  };

  // Opens WhatsApp with their sign-in details. The window opens at the tap (so it is not blocked), then gets the link.
  const sendOnWhatsApp = async (user) => {
    const win = window.open("", "_blank");
    let password = null;
    if (user.passwordViewable) {
      try { password = (await api.get(`/users/${user._id}/password`)).data.password; } catch { password = null; }
    }
    const url = whatsappLink(user.phone, loginMessage({ name: user.name, kitchen: user.kitchenName || "your kitchen", email: user.email, password }));
    if (win) { win.opener = null; win.location.href = url; } else window.location.assign(url);
  };

  const personRow = (u) => {
    const block = switchOffBlock(u, selfId);
    return (
      <li key={u._id} {...focusRow(u._id)} className={`kg-row kp-user${u.active ? "" : " kp-user--off"}`}>
        <div className="kp-user__head">
          <span className="kp-user__icon" aria-hidden="true">{isKitchenRole(u.role) ? <UserRound size={18} /> : <Shield size={18} />}</span>
          <span className="kp-user__name">
            <strong>{u.name}{String(u._id) === String(selfId) && <span className="kp-muted"> · you</span>}</strong>
            <span className={`kg-pill ${u.active ? "kg-pill--ok" : "kg-pill--routine"}`}>{u.active ? (isKitchenRole(u.role) ? "Active" : ROLE_LABEL[u.role]) : "Switched off"}</span>
          </span>
          <span className="kp-user__tools">
            {isKitchenRole(u.role) && (
              <button type="button" className="kg-chip kp-icon kp-chip--whatsapp" disabled={!u.phone} onClick={() => sendOnWhatsApp(u)}
                aria-label={`Send ${u.name} their sign-in details on WhatsApp`} title={u.phone ? "Send sign-in details on WhatsApp" : "Add a WhatsApp number first"}><WhatsAppIcon size={18} /></button>
            )}
            <button type="button" className="kg-chip kp-icon kp-chip--edit" disabled={Boolean(busyId)} onClick={() => setEditing(u)} aria-label={`Edit ${u.name}`} title="Edit"><Edit3 size={16} aria-hidden="true" /></button>
            <button type="button" className={`kg-chip kp-icon${u.active ? " kp-chip--danger" : " kp-chip--ok"}`} disabled={Boolean(busyId) || (u.active && Boolean(block))}
              onClick={() => switchAccount(u)} aria-label={`${u.active ? "Switch off" : "Switch on"} ${u.name}`} title={u.active ? block || "Switch off" : "Switch on"}><Power size={16} aria-hidden="true" /></button>
          </span>
        </div>
        <dl className="kp-facts kp-facts--user">
          <div><dt>Login ID</dt><dd className="kp-wrap">{u.email}</dd></div>
          {isKitchenRole(u.role) && <div><dt>WhatsApp</dt><dd>{u.phone ? formatPhone(u.phone) : <span className="kp-muted">No number yet. Tap the pencil to add it.</span>}</dd></div>}
          <div><dt>Last signed in</dt><dd>{lastSeen(u.lastLoginAt)}</dd></div>
        </dl>
      </li>
    );
  };

  const card = (c) => {
    const expanded = isOpen(c.id);
    const off = c.all.filter((u) => !u.active).length;
    return (
      <li key={c.id} className={`kg-glass kp-card${expanded ? " kp-card--open" : ""}`}>
        <button type="button" className="kp-card__head" aria-expanded={expanded} aria-controls={`users-${c.id}`} onClick={() => toggle(c.id)}>
          <span className="kp-mark" aria-hidden="true">{c.kitchen ? (c.kitchen.logoUrl ? <img src={c.kitchen.logoUrl} alt="" /> : initial(c.name)) : <Shield size={20} />}</span>
          <span className="kp-card__title">
            <strong>{c.name}{c.kitchen?.isCentralStore && <span className="kg-pill kg-pill--low kp-store-pill">Central store</span>}</strong>
            <small><Users size={12} aria-hidden="true" /> {c.all.length === 0 ? "No users yet" : `${plural(c.all.length, "user", "users")}${off ? ` · ${off} switched off` : ""}`}</small>
          </span>
          <ChevronDown size={20} className="kp-card__chevron" aria-hidden="true" />
        </button>
        {expanded && (
          <div className="kp-card__body" id={`users-${c.id}`}>
            {c.kitchen && <KitchenDetails kitchen={c.kitchen} userCount={c.all.length} onChanged={load} confirm={confirm} />}
            <section className="kp-section" aria-label={`People of ${c.name}`}>
              <div className="kp-section__head">
                <h3>People</h3>
                <span className="kp-section__actions">
                  <button type="button" className="kg-chip kp-icon kp-chip--edit" onClick={() => setAdding(c.kitchen ? c.id : "")}
                    aria-label={c.kitchen ? `Add a user to ${c.name}` : "Add an admin"} title={c.kitchen ? "Add user" : "Add admin"}><UserPlus size={16} aria-hidden="true" /></button>
                </span>
              </div>
              {c.shown.length === 0
                ? <p className="kp-muted">{c.kitchen ? "No one signs in here yet." : "No admins."}</p>
                : <ul className="kp-users">{c.shown.map(personRow)}</ul>}
            </section>
          </div>
        )}
      </li>
    );
  };

  let body;
  if (error && !users) body = <ErrorState message={error} onRetry={load} />;
  else if (!users) body = <div className="kg-glass setup-state" role="status"><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Loading…</div>;
  else if (cards.length === 0) body = <EmptyState className="kg-glass setup-state" title="No one matches">Try a different search or fewer filters.</EmptyState>;
  else body = <ul className="kp-cards" aria-label="Users by kitchen">{cards.map(card)}</ul>;

  return (
    <div className="setup-shell">
      <PageHeader
        title="Users"
        subtitle="Every kitchen and the people who sign in there. Open a kitchen to change its details, or to message, edit or switch off its people."
        actions={(
          <>
            <Button variant="ghost" onClick={() => setAddingKitchen(true)}><Plus size={16} aria-hidden="true" /> Add kitchen</Button>
            <Button onClick={() => setAdding("")}><Plus size={16} aria-hidden="true" /> Add user</Button>
          </>
        )}
      />
      <div className="setup-page">
        <ListToolbar
          search={{ value: filters.query, onChange: filters.setQuery, label: "Search name, Login ID or WhatsApp number", placeholder: "Search name, Login ID or number" }}
          groups={groups} multi={filters.multi} onToggle={filters.toggle}
          chips={chips} onRemoveChip={filters.removeChip} activeCount={filters.activeCount} filtered={filters.filtered} onClearAll={filters.clearAll}
          shown={list.length} total={(users || []).length} loading={!users}>
          <TableExport name="Users" columns={EXPORT_COLUMNS} rows={list} disabled={!users || list.length === 0}
            filters={[...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: filters.query.trim() }]} />
        </ListToolbar>
        {body}
      </div>
      {editing && <UserEditDialog user={editing} kitchens={kitchens} isSelf={String(editing._id) === String(selfId)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {addingKitchen && <AddKitchenDialog existingNames={kitchens.map((k) => k.name)} canManageUsers onClose={() => setAddingKitchen(false)} onAdded={kitchenAdded} />}
      {adding !== null && <AddUserDialog kitchens={kitchens} kitchenId={adding} onClose={() => setAdding(null)} onAdded={() => { setAdding(null); load(); }} />}
      {dialog}
    </div>
  );
}
