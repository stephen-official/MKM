import { describe, expect, it } from "vitest";
import { newUserErrors, newUserPayload, searchUsers, switchOffBlock } from "./usersList.js";

const u = (name, role, active = true, extra = {}) => ({ _id: name, name, email: `${name.toLowerCase()}@x.in`, role, active, godownId: null, phone: "", ...extra });
const users = [u("Asha", "user", true, { godownId: "k1", phone: "+919876543210" }), u("Bala", "user", true, { godownId: "k2" }), u("Chitra", "admin"), u("Dev", "super_admin"), u("Esha", "user", false, { godownId: "k1" }), u("Farid", "admin", false)];

describe("users list", () => {
  it("searches name, login ID or number, A to Z", () => {
    expect(searchUsers(users, "").map((x) => x.name)).toEqual(["Asha", "Bala", "Chitra", "Dev", "Esha", "Farid"]);
    expect(searchUsers(users, "DEV@").map((x) => x.name)).toEqual(["Dev"]);
    expect(searchUsers(users, "98765").map((x) => x.name)).toEqual(["Asha"]);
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
