import { describe, expect, it } from "vitest";
import { filterUsers, newUserErrors, newUserPayload, switchOffBlock, tabCounts, tabOf } from "./usersList.js";

const u = (name, role, active = true, extra = {}) => ({ _id: name, name, email: `${name.toLowerCase()}@x.in`, role, active, godownId: null, phone: "", ...extra });
const users = [u("Asha", "user", true, { godownId: "k1", phone: "+919876543210" }), u("Bala", "user", true, { godownId: "k2" }), u("Chitra", "admin"), u("Dev", "super_admin"), u("Esha", "user", false, { godownId: "k1" }), u("Farid", "admin", false)];

describe("users list", () => {
  it("puts switched-off people on their own tab, whatever their role", () => {
    expect(users.map(tabOf)).toEqual(["staff", "staff", "admins", "admins", "off", "off"]);
    expect(tabCounts(users)).toEqual({ staff: 2, admins: 2, off: 2 });
  });
  it("filters by tab, kitchen and search (name, login ID or number), A to Z", () => {
    expect(filterUsers(users, { tab: "staff" }).map((x) => x.name)).toEqual(["Asha", "Bala"]);
    expect(filterUsers(users, { tab: "staff", kitchenId: "k2" }).map((x) => x.name)).toEqual(["Bala"]);
    expect(filterUsers(users, { tab: "admins", query: "DEV@" }).map((x) => x.name)).toEqual(["Dev"]);
    expect(filterUsers(users, { tab: "staff", query: "98765" }).map((x) => x.name)).toEqual(["Asha"]);
    expect(filterUsers(users, { tab: "off" }).map((x) => x.name)).toEqual(["Esha", "Farid"]);
  });
  it("will not offer to switch off your own account", () => {
    expect(switchOffBlock(users[3], "Dev")).toMatch(/own account/);
    expect(switchOffBlock(users[2], "Dev")).toBe("");
  });
  it("checks a new kitchen account needs a kitchen, an 8-character password and a mobile number", () => {
    const form = { name: "Meena", email: "meena@x.in", role: "user", godownId: "", password: "short", phone: "123", confirmSuperAdmin: false };
    expect(Object.keys(newUserErrors(form)).sort()).toEqual(["godownId", "password", "phone"]);
    expect(newUserErrors({ ...form, godownId: "k1", password: "Mango-4821", phone: "9876543210" })).toEqual({});
  });
  it("checks admins need only a name and email, and a super admin a confirmation", () => {
    expect(newUserErrors({ name: "R", email: "r@x.in", role: "admin", godownId: "", password: "", phone: "" })).toEqual({});
    expect(newUserErrors({ name: "R", email: "r@x.in", role: "super_admin", godownId: "", password: "", phone: "", confirmSuperAdmin: false }).confirmSuperAdmin).toBeTruthy();
    expect(newUserErrors({ name: " ", email: "nope", role: "admin", godownId: "", password: "", phone: "" })).toEqual({ name: "Enter a name.", email: "Enter a valid email or Login ID." });
  });
  it("builds the request for each kind", () => {
    expect(newUserPayload({ name: " Meena ", email: " m@x.in ", role: "user", godownId: "k1", password: "Mango-4821", phone: "9876543210" }))
      .toEqual({ name: "Meena", email: "m@x.in", phone: "9876543210", role: "user", godownId: "k1", password: "Mango-4821" });
    expect(newUserPayload({ name: "R", email: "r@x.in", role: "super_admin", godownId: "", password: "", phone: "" })).toEqual({ name: "R", email: "r@x.in", role: "super_admin", confirmSuperAdmin: true });
  });
});
