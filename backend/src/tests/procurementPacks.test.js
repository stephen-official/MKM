import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { startDb, clearDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";

let app;
let admin;
let cook;
let kitchen;
let rice;
let bag;

before(async () => {
  await startDb();
  ({ app } = await import("../app.js"));
});
after(stopDb);

beforeEach(async () => {
  await clearDb();
  kitchen = await createGodown("Pack Kitchen");
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg", stockGroupId: group._id });
  rice = await StockItem.create({
    name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 58,
    soldInPacks: true, packs: [{ name: "Bag", size: 25, price: 1450 }],
  });
  bag = rice.packs[0];
  admin = await createUser({ role: "admin" });
  cook = await createUser({ role: "user", godownId: kitchen._id });
});

const auth = (actor, method, url) => request(app)[method](url).set("Authorization", `Bearer ${actor.token}`);
const packed = (quantity, price = 1450) => ({
  stockItemId: rice._id, packId: bag._id, packName: bag.name, packSize: bag.size,
  packQuantity: quantity, packPrice: price,
});

test("a kitchen supply request stores the chosen pack snapshot", async () => {
  const response = await auth(cook, "post", "/api/indent-requests").send({
    items: [{ ...packed(2), qtyBaseUnit: 50 }], note: "Monthly rice",
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(response.body.items[0].packQuantity, 2);
  assert.equal(response.body.items[0].qtyBaseUnit, 50);
});
