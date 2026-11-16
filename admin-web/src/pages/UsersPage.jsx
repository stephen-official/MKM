import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, LoadingState, PageHeader, Tabs } from "../components/ui/index.jsx";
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
import { TABS, filterUsers, switchOffBlock, tabCounts } from "./users/usersList.js";

const ROLE_BADGE = { super_admin: ["info", "Super-admin"], admin: ["neutral", "Admin"], user: ["neutral", "Kitchen"] };
const errorOf = (error, fallback) => error?.response?.data?.message || fallback;
const EXPORT_COLUMNS = [
  { label: "Name", value: (u) => u.name },
  { label: "Login ID", value: (u) => u.email },
  { label: "WhatsApp", value: (u) => (u.phone ? formatPhone(u.phone) : "") },
  { label: "Role", value: (u) => ROLE_BADGE[u.role]?.[1] || u.role },
  { label: "Kitchen", value: (u) => u.kitchenName || "" },
  { label: "Status", value: (u) => (u.active ? "Active" : "Switched off") },
  { label: "Last signed in", value: (u) => (u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "") },
  { label: "Updated", value: (u) => (u.updatedAt ? formatDateTime(u.updatedAt) : "") }
];

/* Users: everyone who signs in, in one place (super admin). Tabs: Kitchen staff, Admins, Switched off. Search and a kitchen
   filter; a row opens its edit popup, sends sign-in details on WhatsApp, or switches the account off and on. The list is kept
   in the address (?tab=, ?kitchen=) so a Kitchens card can link straight to its people. Laid out like HungerHunt's Users. */
export function UsersPage() {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.value === params.get("tab")) ? params.get("tab") : "staff";
  const [users, setUsers] = useState(null);
  const [kitchens, setKitchens] = useState([]);
  const [error, setError] = useState("");
  const filters = useListFilters({ multi: ["kitchen", "role"] });
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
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

  // A tab holds different people, so changing it drops the ticked kitchens and roles (the search stays).
  const setTab = (next) => setParams((previous) => {
    const params = new URLSearchParams(previous);
    if (next === "staff") params.delete("tab"); else params.set("tab", next);
    params.delete("kitchen");
    params.delete("role");
    return params;
  }, { replace: true });

  const counts = useMemo(() => tabCounts(users || []), [users]);
  // This tab's people after the search; the ticked kitchens and roles narrow them further. The panel's options come from this tab.
  const tabRows = useMemo(() => filterUsers(users || [], { tab, query: filters.query }), [users, tab, filters.query]);
  const kitchenOf = (u) => u.godownId || "";
  const kitchenName = (id) => kitchens.find((k) => String(k._id) === String(id))?.name || id;
  const groups = useMemo(() => [
    ...(tab !== "admins" ? [{ key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(tabRows, kitchenOf, kitchenName) }] : []),
    ...(tab !== "staff" ? [{ key: "role", legend: "Role", chip: "", options: facetOptions(tabRows, (u) => u.role, (role) => ROLE_BADGE[role]?.[1] || role) }] : []),
  ], [tab, tabRows, kitchens]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => applyMulti(tabRows, filters.multi, { kitchen: kitchenOf, role: (u) => u.role }), [tabRows, filters.multi]);
  const chips = buildChips({ groups, multi: filters.multi });
  const { focusRow } = useFocusRow(Boolean(users));
  const oneKitchen = filters.multi.kitchen.length === 1 ? filters.multi.kitchen[0] : "";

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

  let body;
  if (error && !users) body = <ErrorState message={error} onRetry={load} />;
  else if (!users) body = <LoadingState label="Loading users…" />;
  else if (list.length === 0) {
    body = <EmptyState title={filters.filtered ? "No one matches" : tab === "off" ? "No one is switched off" : "No users here yet"}>{filters.filtered ? "Try a different search or fewer filters." : tab === "off" ? "Anyone you switch off appears here." : "Use Add user to add someone."}</EmptyState>;
  } else {
    body = (
      <DataTable cards className="table--compact">
        <thead>
          <tr>
            <th scope="col">Name</th><th scope="col">Contact</th><th scope="col">Role</th><th scope="col">Kitchen</th><th scope="col">Status</th>
            <th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {list.map((u) => {
            const block = switchOffBlock(u, selfId);
            return (
              <tr key={u._id} {...focusRow(u._id)}>
                <th scope="row">{u.name}{String(u._id) === String(selfId) && <span className="page-subtitle"> · you</span>}</th>
                <td>
                  <div>{u.email}</div>
                  <div className="page-subtitle">{u.phone ? formatPhone(u.phone) : "No WhatsApp number"}</div>
                </td>
                <td><Badge variant={ROLE_BADGE[u.role]?.[0] || "neutral"}>{ROLE_BADGE[u.role]?.[1] || u.role}</Badge></td>
                <td>{u.kitchenName || "—"}</td>
                <td>
                  {u.active ? <Badge variant="success">Active</Badge> : <Badge variant="warn">Switched off</Badge>}
                  <div className="page-subtitle">{u.active ? `Signed in: ${lastSeen(u.lastLoginAt)}` : ""}</div>
                </td>
                <td>
                  <div className="row-actions">
                    {isKitchenRole(u.role) && (
                      <Button size="sm" variant="ghost" disabled={!u.phone} onClick={() => sendOnWhatsApp(u)} title={u.phone ? "Send sign-in details on WhatsApp" : "Add a WhatsApp number first"} aria-label={`Send ${u.name} their sign-in details on WhatsApp`}><WhatsAppIcon size={16} /></Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>Edit</Button>
                    <Button size="sm" variant={u.active ? "danger" : "ghost"} disabled={Boolean(busyId) || (u.active && Boolean(block))} title={u.active ? block || "Switch this account off" : "Switch this account on"} onClick={() => switchAccount(u)}>
                      {u.active ? "Switch off" : "Switch on"}
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
    );
  }

  return (
    <>
      <PageHeader title="Users" subtitle="Everyone who signs in: kitchen staff and admins. Change details, passwords and kitchens here."
        actions={<Button onClick={() => setAdding(true)}>Add user</Button>}>
        <Tabs label="Users" value={tab} onChange={setTab} items={TABS.map((t) => ({ ...t, count: users ? counts[t.value] : undefined }))} />
      </PageHeader>
      <ListToolbar
        search={{ value: filters.query, onChange: filters.setQuery, label: "Search name, Login ID or WhatsApp number", placeholder: "Search name, Login ID or number" }}
        groups={groups} multi={filters.multi} onToggle={filters.toggle}
        chips={chips} onRemoveChip={filters.removeChip} activeCount={filters.activeCount} filtered={filters.filtered} onClearAll={filters.clearAll}
        shown={list.length} total={tabRows.length} loading={!users}>
        <TableExport name="Users" columns={EXPORT_COLUMNS} rows={list} disabled={!users || list.length === 0}
          filters={[{ label: "Tab", value: TABS.find((t) => t.value === tab)?.label }, ...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: filters.query.trim() }]} />
      </ListToolbar>
      <Card>{body}</Card>
      {editing && <UserEditDialog user={editing} kitchens={kitchens} isSelf={String(editing._id) === String(selfId)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {adding && <AddUserDialog kitchens={kitchens} kitchenId={tab === "staff" ? oneKitchen : ""} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); load(); }} />}
      {dialog}
    </>
  );
}
