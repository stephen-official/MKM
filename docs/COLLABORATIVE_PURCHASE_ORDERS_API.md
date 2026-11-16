# Collaborative Purchase Orders API

Base path: `/api/procurement/collaborative-purchase-orders`

All endpoints require a bearer access token. Kitchen users can read every collaborative order, open an order, and manage their own kitchen's contribution while it is open. Admins can read every order and control its status.

Quantities are always stored and returned in the product's base unit. Pack fields are optional snapshots and follow the same format as the existing procurement APIs.

## Endpoints

### List orders

`GET /?status=open&page=1&limit=25`

For a list without history, add `view=summary` (for example, `GET /?view=summary&status=open&page=1&limit=25`). Summary items omit the `events` key; all other order fields, kitchen visibility rules and pagination are identical to the default list. The query excludes history from MongoDB results and skips history population. Fetch `GET /:id` for the complete visible history. The default list continues to include history for existing clients.

Available statuses are `open`, `closed`, `approved`, `ordered`, and `cancelled`. The response contains `items`, `page`, `limit`, `total`, and `pages`.

### Get one order

`GET /:id`

The response includes each kitchen contribution plus `kitchenCount` and `combinedItems`, which totals each product across all kitchens.

What a kitchen user sees is limited: its own contribution is complete, but other kitchens' contributions list only `stockItemId` per item (no quantities, pack details or note), and `combinedItems` lists products without `qtyBaseUnit`. Admins see everything. As on every endpoint, price fields (`packPrice`, pack `price`, `pricePerUnit` and so on) are removed from kitchen responses by `kitchenPriceFilter` (`backend/src/utils/kitchenSafe.js`).

### History

Every order (in the list and on its own) carries `events`, its history oldest first. Each event is written in the same save as the change it records and is never edited afterwards:

```json
{ "action": "rejected", "at": "2026-11-03T17:35:00.000Z", "actorId": { "_id": "…", "name": "Asha" }, "actorRole": "admin",
  "godownId": { "_id": "…", "name": "Gandhi Nagar School" }, "items": [{ "stockItemId": { "_id": "…", "name": "Dal" }, "packId": null, "qtyBaseUnit": 4, "fromQtyBaseUnit": null }],
  "fromStatus": null, "toStatus": null, "note": "Dal is still in stock" }
```

| `action` | Recorded when | `godownId` | Notes |
| --- | --- | --- | --- |
| `raised` | An order is opened (also follow-up orders for a delivery shortfall) | the kitchen it is for | `items` as asked; `toStatus` `open` |
| `joined`, `edited`, `left` | A kitchen joins, changes its items, or leaves | that kitchen | `items` is the kitchen's list (rejected lines left out of `edited`) |
| `approved` | Lines, a kitchen, or the whole order are approved (also "approve and send") | the kitchen, or null for the whole order | whole order: `fromStatus` → `approved` |
| `rejected` | Lines or a kitchen's remaining items are rejected | that kitchen | `note` is the reason |
| `quantity_changed` | An admin changes a quantity (Change & approve, `POST /:id/adjust`) | that kitchen | `items[0]` has `fromQtyBaseUnit` and `qtyBaseUnit` |
| `items_changed` | A super-admin changes a kitchen's items (`PUT /:id/kitchens/:godownId/items`) | that kitchen | `items` lists only the lines that changed: `fromQtyBaseUnit` null = added, `qtyBaseUnit` null = removed. Nothing is recorded when the list did not change |
| `closing_time_changed` | A super-admin moves the closing time (`PATCH /:id/closing-time`) | null | `fromClosesAt` and `toClosesAt` |
| `purchase_updated` | Supplier, invoice, per-item suppliers or bulk expiry dates change | null | `note` lists what changed |
| `status_changed` | The order is closed, ordered or cancelled | null | `fromStatus`/`toStatus`; `note` is the cancellation reason or the supplier set while ordering. When the ordering window ends, `actorRole` is `system` and `actorId` null |
| `dispatched` | Lines are sent (one event per kitchen) | that kitchen | the lines sent |
| `received` | A kitchen receives what arrived | that kitchen | the lines added to stock |
| `problem_raised` | A kitchen reports a delivery problem while receiving | that kitchen | `note` lists the reasons |
| `problem_settled` | An admin settles a delivery problem | that kitchen | `items[0]`: accepted `qtyBaseUnit` and ordered `fromQtyBaseUnit`; `note` names any follow-up order |
| `lines_closed` | An ordered order is completed or cancelled and lines that had not arrived are closed (one event per kitchen) | that kitchen | `items` are the closed lines; `note` is the reason the kitchen reads |
| `completed` | An admin marks a placed order complete (`POST /:id/complete`) | null | `note` is the admin's note, or how many lines were not delivered |

`actorRole` is `kitchen`, `admin` or `system`. Kitchens see only order-wide events (`godownId` null) and their own kitchen's; admins see all. Orders from before the history was kept have `events: []`.

### Open an order (kitchen, or admin on a kitchen's behalf)

`POST /`

```json
{
  "title": "Weekly staples",
  "orderNote": "Combine delivery with the regular vendor run",
  "neededIn": "1w",
  "note": "Kitchen A quantities",
  "items": [
    { "stockItemId": "PRODUCT_ID", "qtyBaseUnit": 20 }
  ]
}
```

The creating kitchen's contribution is added automatically. `items` must contain at least one available product with a positive quantity.

When the items are needed is chosen, not typed: send `neededIn` (`1d`, `3d`, `1w`, `2w` or `1m`) or `"emergency": true` (needed within 1 hour). The server stores `neededBy`, `emergency` and `closesAt` on the order; a typed `neededBy` date is ignored and the request fails with 400 unless `neededIn` or `emergency` is given.

`closesAt` is when other kitchens can no longer join. The order stays open for whichever is longer: the time until `neededBy` minus 3 days, or 25% of the time until `neededBy`. For example, needed in 10 days closes after 7 days; needed in 5 hours closes after 1¼ hours; an emergency closes after 15 minutes. These are the default figures; a super-admin can change them (see below). Orders keep the dates worked out when they were opened.

## Ordering settings

Base path: `/api/ordering-settings`

`GET /` (any signed-in user) returns `{ settings, version }`. `settings` holds `neededInOptions` (`{ key, label, hours }` for the "needed by" dropdown), `emergencyHours`, `closeBeforeHours` and `minOpenShare`. `version` is 0 until the figures are first saved, and the defaults in `backend/src/ordering/window.js` apply until then.

`PUT /` (super-admin only) with `{ expectedVersion, settings }` saves all four figures. If someone else saved since `expectedVersion`, it fails with 409 `VERSION_CONFLICT`. Figures outside these limits fail with 400 `INVALID_INPUT`: 1–10 options with unique short keys, labels up to 30 characters and 1 hour to 1 year each; emergency 15 minutes to 24 hours; closing before delivery 0–60 days; shortest window 5%–95%.

An admin opens an order for a kitchen by also sending `godownId`. The contribution then belongs to that kitchen, which can edit it like its own (any cook of that kitchen can), and the same product availability rules as for kitchens apply. The order records who raised it in `source`: `"kitchen"` or `"admin"` (orders from before this field read as `"kitchen"`; follow-up orders opened when a delivery problem is settled are `"admin"`).

An admin may also send `"approve": true` ("Approve and send"): that kitchen's items are approved as the order is created, exactly as `POST /:id/approve { godownId }` would. The order stays `open`, so other kitchens can still join until it closes, and their items wait for review as usual. Approval never adds stock; the kitchen's stock goes up only when it receives the delivery. A kitchen sending `approve` gets 403.

### Join an open order (kitchen only)

`POST /:id/contributions`

```json
{
  "note": "Kitchen B quantities",
  "items": [
    { "stockItemId": "PRODUCT_ID", "qtyBaseUnit": 12 }
  ]
}
```

A kitchen can have only one contribution per order.

### Edit the current kitchen's contribution

`PUT /:id/contributions/me`

The body is the same as the join request. It replaces that kitchen's complete item list, with two limits once an admin has approved something:

- An approved line (it has `approvedAt`) must come back unchanged, and no other line may name the same product. Otherwise the request fails with 409 `LINE_APPROVED`. Lines not yet approved can still be changed, removed or added.
- If the kitchen's whole share is approved (the contribution has `approvedAt`), any edit fails with 409 `SHARE_APPROVED`.

Edits are saved with a version check, so if the order changed since it was read (for example an approval landed), the request fails with 409 `VERSION_CONFLICT` and should be retried after reloading.

### Leave an order

`DELETE /:id/contributions/me`

The kitchen that originally opened the order cannot leave it, but can edit its contribution. Other kitchens may leave while the order is open, unless any of their lines is approved (409 `LINE_APPROVED`).

### Approve (admin only)

`POST /:id/approve`

| Body | Effect |
| --- | --- |
| `{}` | Approves every kitchen's share and moves the order to `approved`, closing it to every kitchen |
| `{ "godownId": "KITCHEN_ID" }` | Approves that kitchen's whole share; other kitchens carry on |
| `{ "godownId": "KITCHEN_ID", "items": [{ "stockItemId": "PRODUCT_ID", "packId": "optional" }] }` | Approves those lines of that kitchen's share; the rest stays editable |

Approval works while the order is `open` or `closed` (otherwise 409 `ORDER_CLOSED`). Approved lines and shares carry `approvedAt` and `approvedBy`. A kitchen or product that is not on the order gives 404. Rejected lines are skipped by "approve all" and "approve kitchen" (a kitchen whose remaining items were all rejected is not approved); naming a rejected line gives 409 `LINE_REJECTED`, and approving a rejected kitchen 409 `SHARE_REJECTED`. An order with no non-rejected items cannot be approved (409 `NO_ITEMS_TO_APPROVE`); cancel it instead.

### Reject (admin only)

`POST /:id/reject`

| Body | Effect |
| --- | --- |
| `{ "godownId": "KITCHEN_ID", "reason": "…" }` | Rejects every line of that kitchen's share not yet approved and locks the share (approved lines stay approved) |
| `{ "godownId": "KITCHEN_ID", "items": [{ "stockItemId": "PRODUCT_ID", "packId": "optional" }], "reason": "…" }` | Rejects just those lines; the rest stays editable and reviewable |

`reason` (up to 500 characters) is required (400 `REASON_REQUIRED`) and the kitchen sees it; other kitchens do not. Rejected lines (and a rejected share) carry `rejectedAt`, `rejectedBy` and `rejectionReason`. A decision is final: an approved line cannot be rejected (409 `LINE_APPROVED`), a rejected one cannot be approved or rejected again (409 `LINE_REJECTED`), and a rejected or fully approved kitchen gives 409 `SHARE_REJECTED` / `SHARE_APPROVED`. Rejecting works while the order is `open` or `closed` (otherwise 409 `ORDER_CLOSED`). To stop the whole order, cancel it through `PATCH /:id/status`.

A rejected line stays on the order as a record. It is left out of `combinedItems` (it is not bought), is never dispatched or received, and does not appear in the product ledger. A share counts as dispatched or delivered once every line that was not rejected is. When the kitchen edits its items, rejected lines are kept whether or not they are sent back; asking for a rejected product again on the same order gives 409 `LINE_REJECTED`, and a rejected share cannot be edited (409 `SHARE_REJECTED`).

### Change a requested quantity (admin only)

`POST /:id/adjust` with `{ "godownId": "KITCHEN_ID", "stockItemId": "PRODUCT_ID", "packId": "optional", "quantity": 3 }` changes one line while the order is `open` or `closed`. For a packed line, `quantity` is the number of packs; otherwise it is in the product's base unit. The change also approves that line. The response keeps the kitchen's original amount in `requestedQtyBaseUnit` and, for packed lines, `requestedPackQuantity`, and records `adjustedAt` and `adjustedBy`. Like the super-admin's items change below, it sets the kitchen's `adminChange`, so the kitchen sees one "Your admin changed items" notice for either kind of change. Rejected lines and finished orders cannot be changed.

### Dispatch (admin only)

`POST /:id/dispatch`

| Body | Effect |
| --- | --- |
| `{}` | Dispatch all: sends every kitchen's lines that have not been sent yet |
| `{ "godownId": "KITCHEN_ID" }` | Sends that kitchen's remaining lines |
| `{ "godownId": "KITCHEN_ID", "items": [{ "stockItemId": "PRODUCT_ID", "packId": "optional" }] }` | Sends just those lines; the rest can follow later |

The order is placed once (`ordered`), but lines are sent separately: each line gets `dispatchedAt` and `dispatchedBy`, and the contribution gets them too once all its lines are sent. Whole lines only; a short quantity is a delivery problem, not a partial dispatch. The order must be `ordered` (otherwise 409 `NOT_ORDERED`); if nothing in the request is left to send, 409 `ALREADY_DISPATCHED`. Contributions dispatched before lines were tracked carry `dispatchedAt` only on the contribution; read a line as sent when either is set.

### Upload a receiving photo (kitchen only)

`POST /:id/photos` — multipart form, one field `photo` (JPEG, PNG or WebP, up to 8 MB)

Returns 201 `{ url }`. The kitchen must be on the order (otherwise 404). The URL goes into `photos.goods` or `photos.label` of the receive body below. Photos are stored on Cloudinary (folder `mkm/receipts`, limited to 1600 px) when `CLOUDINARY_URL` or the three `CLOUDINARY_*` keys are set; otherwise they are written under the API's own `/uploads/receipts/` and the URL points at this API (local development and tests). Errors: `INVALID_INPUT` (400, not an image), `PHOTO_TOO_LARGE` (400), `PHOTO_REQUIRED` (400, no file).

### Upload a voice note (kitchen only)

`POST /:id/voice-notes` — multipart form, one field `audio` (webm, m4a/mp4, mp3, ogg or wav, up to 5 MB)

Returns 201 `{ url }` for `problem.voiceNoteUrl` in the receive body. Same storage and kitchen check as photos (Cloudinary folder `mkm/voice-notes`, else `/uploads/voice-notes/`). The note is kept as audio only; there is no transcription.

### Receive what has arrived (kitchen only)

`POST /:id/receive`

```json
{
  "items": [
    {
      "stockItemId": "<product id>",
      "packId": "<pack id, when this is a pack line>",
      "photos": { "goods": "<url>", "label": "<url>" },
      "expiryDate": "2027-03-31",
      "mfgDate": "2026-09-01",
      "lotNumber": "B-4471",
      "storage": "room",
      "notes": ""
    }
  ]
}
```

"All received": adds every line of the kitchen's own share that is on the way (sent, not yet received) to its stock, creates a stock batch per line and sets `deliveredAt`, `deliveredBy` and `trackingId` on those lines, all in one transaction. Lines sent later are received later. The contribution gets `deliveredAt` once every line is received.

`items` carries the FSSAI receiving details, one entry per arriving line. `packId` identifies the line when the same product appears in more than one pack size; it may be omitted when that product has only one arriving line. Entries for other products are ignored; a missing or ambiguous entry fails with 400 `MISSING_ITEM_DETAILS`, and nothing is added to stock:

- `photos.goods` and `photos.label` (required): URLs returned by the photo upload endpoint, or any `https://` URL. Missing or malformed → 400 `PHOTO_REQUIRED`.
- `expiryDate` (`YYYY-MM-DD`): required unless the product's `expiryRequired` is `false` (the product in each line carries that flag). Missing → 400 `EXPIRY_REQUIRED`; already passed in business time → 400 `EXPIRED_GOODS`, with a message telling the kitchen to call the central store.
- `mfgDate` (`YYYY-MM-DD`, optional): must not be in the future.
- `lotNumber` (optional, up to 60): the manufacturer's batch number read off the label.
- `storage` (optional): `room`, `fridge` or `freezer`.
- `notes` (optional, up to 500).

Each stock batch (`sourceType: "collaborative_order"`, `sourceId` = the order, priced at the product's `pricePerUnit` for valuation) stores these fields plus `trackingId` (`MKM-YYMM-NNNN`: year and month of receipt, then a running number that restarts each month and is unique across kitchens), `condition: "good"`, and a copy of the order's supplier as `supplierName` and `supplierFssaiLicence` (blank when the order has no supplier). `GET /api/procurement/stock-batches` (admin) returns them.

**Problem with an item (Phase 3).** Instead of receiving an item, the kitchen reports a problem on it in the same call by adding `problem` to that item's entry:

```json
{ "stockItemId": "<product id>", "photos": { "goods": "<url>" }, "expiryDate": "2027-03-31",
  "problem": { "reason": "short", "receivedQtyBaseUnit": 60, "note": "Only 60 kg came", "voiceNoteUrl": "<url>" } }
```

`reason` is `short`, `excess`, `damaged`, `wrong_item` or `expired`. `receivedQtyBaseUnit` is the usable quantity that actually arrived (default 0; `short` must be below the ordered quantity, `excess` above it, and `wrong_item` must be 0 because it cannot be credited as the ordered product). The goods photo is always required; the label photo is optional; an expiry is required only when some usable quantity arrived and the product needs one. The item is **not** added to stock: a `DeliveryTicket` is created, the line gets `ticketId` (populated as `{ status, reason, receivedQtyBaseUnit, resolution, raisedAt }`) and stays undelivered, and it no longer counts as on the way. The other items in the call are received as normal. The share is delivered only once every line, including settled problems, is delivered. Settlement by the admin is described under Delivery problems below.

If nothing is on the way, 409 `NOT_DISPATCHED`; once everything is received, 409 `ALREADY_DELIVERED`. The product ledger lists each received line as a `RECEIVED` row on the day it arrived, referenced by `orderNo`.

### Supplier and invoice (admin only)

`PATCH /:id/purchase`

```json
{ "supplierId": "<supplier id>", "invoiceNo": "INV-2026-0042",
  "supplierOverrides": [{ "stockItemId": "<product id>", "supplierId": "<other supplier id>" }],
  "expiryDates": [{ "stockItemId": "<product id>", "expiryDate": "2027-03-31" }] }
```

Any key may be sent alone; only the keys present change. `supplierOverrides` is for a combined order split across vendors: one active supplier per product that did **not** come from the order's supplier (`null` clears it; products not on the order are refused). Responses carry `supplierByProduct` (`[{ stockItemId, supplierId: { _id, name, fssaiLicence } }]`); a product without an entry came from `supplier`. The kitchen receive screen groups items by supplier, and each stock batch copies the supplier its product came from. `expiryDates` is for bulk buys: one `YYYY-MM-DD` per product on the order (`null` clears it; a product not on the order or a past date is refused, the latter with `EXPIRED_GOODS`). Entries replace the same product's earlier date. Every response carries `expiryByProduct` (`[{ stockItemId, expiryDate }]`); the kitchen app pre-fills its receive form from it, and the cook may still change the date, which is then stored only on that kitchen's stock batch. `supplierId` must be an active supplier (see Suppliers below), or `null` to clear it while the order is still `approved` (an `ordered` order must keep a supplier: 400 `SUPPLIER_REQUIRED`). `invoiceNo` is up to 60 characters and is meant to be filled in after payment. The order must be `approved` or `ordered` (otherwise 409 `NOT_APPROVED`). Every response then carries `supplier` (`{ _id, name, fssaiLicence }` or `null`) and `invoiceNo`; admins also get the raw `supplierId`. Kitchens see `supplier` and `invoiceNo` read-only, and every stock batch they receive copies the supplier (see Receive).

### Change lifecycle status (admin only)

`PATCH /:id/status`

```json
{ "status": "closed" }
```

Cancelling requires `reason` (`{ "status": "cancelled", "reason": "…" }`, otherwise 400 `REASON_REQUIRED`); it is stored as `cancellationReason` and kitchens see it.

Moving to `ordered` requires a supplier: either already set through `PATCH /:id/purchase`, or named in the same call as `{ "status": "ordered", "supplierId": "<supplier id>" }`. Without one, 400 `SUPPLIER_REQUIRED` and the order stays `approved`.

Allowed transitions:

- `open` → `closed` or `cancelled`
- `closed` → `cancelled`
- `approved` → `ordered` or `cancelled`
- `ordered` → `cancelled` (only while something has not arrived; see below)
- `cancelled` is final

`approved` is reached only through `POST /:id/approve` (from `open` or `closed`), so an order is always approved before it is ordered.

**Cancelling an `ordered` order** closes every line that has not arrived (neither sent nor received) with the reason, and keeps the stock that was received. It is refused while a delivery problem is open (409 `PROBLEMS_OPEN`) or a line is on the way (409 `LINES_ON_THE_WAY`), when everything has already arrived (409 `NOTHING_OWED`), and for a completed order (409 `ALREADY_COMPLETED`).

### Mark complete (admin only)

`POST /:id/complete` with `{ "note": "optional" }`

For a placed (`ordered`) order that will not arrive in full. Every line that has not arrived is closed with the reason `Not delivered: the order was completed without this item` (plus the note), using the same line state as a rejected line, so it is never sent, received or shown in the ledger. Received stock stays. The order keeps status `ordered` and gets `completedAt` and `completedBy`; because every line is now received or closed, it reads as delivered. Each kitchen gets a `lines_closed` event with its lines, and the order gets a `completed` event. Refused when the order is not `ordered` or was already completed (409 `NOT_ORDERED`), while a delivery problem is open (409 `PROBLEMS_OPEN`) or a line is on the way (409 `LINES_ON_THE_WAY`), and when nothing is owed (409 `NOTHING_OWED`).

A closed order is never reopened; a kitchen that still needs items starts a new order, or an admin opens one on its behalf.

Closing the order immediately prevents kitchens from adding, editing, or removing contributions. Once `closesAt` passes, the order is closed automatically (with `statusChangedBy: null`) the next time any order is read or changed.

### Change a kitchen's items (super-admin only)

`PUT /:id/kitchens/:godownId/items` with `{ "items": [{ "stockItemId": "...", "qtyBaseUnit": 8 }] }` (the same line shape as a contribution, packs allowed) replaces that kitchen's items while the order is `open` or `closed`, i.e. until it is approved (otherwise 409 `ORDER_CLOSED`). An approved share gives 409 `SHARE_APPROVED`; approved lines must come back unchanged (409 `LINE_APPROVED`). Products new to the kitchen's list follow the kitchen availability rules (409 `PRODUCT_UNAVAILABLE`). A kitchen not on the order gives 404; admins and kitchens get 403.

The kitchen is told: its contribution carries `adminChange: { before: [{ stockItemId: { name, unitId: { symbol } }, qtyBaseUnit, packId, packName, packQuantity }], changedAt, changedBy }`, where `before` is what it had asked for before the first change it has not seen yet (several changes show as one). `adminChange` is `null` when there is nothing to show, including when the super-admin changes the items back. Other kitchens never see it. `POST /:id/adjust` sets it the same way. Each change is recorded as an `items_changed` event.

`POST /:id/contributions/me/change-seen` (kitchen) clears it for that kitchen ("OK"). A kitchen editing its own items clears it too.

### Change the closing time (super-admin only)

`PATCH /:id/closing-time`

```json
{ "closesAt": "2026-11-09T18:00:00+05:30" }
```

Moves an `open` order's closing time later or earlier. The new time must be in the future (400 `INVALID_INPUT`; to close now, use `PATCH /:id/status`) and at least 2 days before `neededBy` (400 `TOO_CLOSE_TO_NEEDED_BY`, so an order needed within 2 days cannot be kept open longer). A closed, approved, ordered or cancelled order, or one whose window has just run out, gives 409 `ORDER_CLOSED`. Admins and kitchens get 403. Returns the order, like the other admin actions. Each move is recorded as a `closing_time_changed` event (order-wide, so every kitchen on the order sees it).

## Delivery problems (admin only)

Base path: `/api/delivery-tickets`. Part of the `purchase-orders` feature.

- `GET /` lists tickets, `?status=open` (default), `settled` or `all`, optionally `&godownId=`. Each ticket: `{ _id, orderId, orderNo, godownId: { name }, stockItemId: { name, unitId: { symbol } }, packId, orderedQtyBaseUnit, reason, receivedQtyBaseUnit, note, voiceNoteUrl, details: { photos, expiryDate, mfgDate, lotNumber, storage }, status, raisedBy: { name }, raisedAt, resolution }`.
- `GET /:id` returns one ticket.

- `POST /:id/settle` with `{ "acceptedQtyBaseUnit": 60, "reorderShortfall": true, "note": "..." }` settles an open ticket in one transaction. `acceptedQtyBaseUnit` (0 up to the ticket's `receivedQtyBaseUnit`, else 400) enters the kitchen's stock as a stock batch built from the ticket's own details (tracking ID, photos, expiry, supplier; `condition` is `partial_damage` for a damaged reason). The order line gets `deliveredAt`, `trackingId` and `receivedQtyBaseUnit` = the accepted quantity, which is also what the product ledger shows. With `reorderShortfall: true` and ordered − accepted > 0, a normal open shared order titled `Missing items from "<original order title>"` (or `Missing <product name>` when the order has no title) is created for that kitchen with the missing quantity (first "needed by" option), and its id is returned in `resolution.followUpOrderId`. Already settled → 409 `ALREADY_SETTLED`.

## Suppliers (admin only)

Base path: `/api/suppliers`. Part of the `purchase-orders` feature.

Supplier records hold the name and FSSAI licence that kitchens see read-only on the orders they receive (Phase 2 of the kitchen receiving work).

- `GET /` lists active suppliers sorted by name; `GET /?status=all` includes archived ones. Each row: `{ _id, name, fssaiLicence, phone, active, createdAt, updatedAt }`.
- `POST /` with `{ name, fssaiLicence, phone? }` creates one (201). The licence must be 14 digits; spaces are removed before checking. Names are unique ignoring case (409 `DUPLICATE_NAME`).
- `PUT /:id` with any of `{ name, fssaiLicence, phone, active }` edits it. Archive by sending `active: false`.

Errors use the shared `{ code, message }` shape: `INVALID_INPUT` (400), `NOT_FOUND` (404), `DUPLICATE_NAME` (409).

## Errors

Errors are `{ "code": "...", "message": "..." }`. Codes: `INVALID_INPUT` (400), `FORBIDDEN` (403), `NOT_FOUND` (404), `ORDER_CLOSED` (409, the order no longer accepts additions or changes), `TOO_CLOSE_TO_NEEDED_BY` (400, a closing time less than 2 days before needed-by), `ALREADY_JOINED` (409), `LINE_APPROVED` (409), `SHARE_APPROVED` (409), `LINE_REJECTED` (409), `SHARE_REJECTED` (409), `NO_ITEMS_TO_APPROVE` (409), `REASON_REQUIRED` (400), `VERSION_CONFLICT` (409), `NOT_ORDERED` (409), `ALREADY_DISPATCHED` (409), `NOT_DISPATCHED` (409), `ALREADY_DELIVERED` (409), `MISSING_ITEM_DETAILS` (400), `PHOTO_REQUIRED` (400), `PHOTO_TOO_LARGE` (400), `EXPIRY_REQUIRED` (400), `EXPIRED_GOODS` (400), `SUPPLIER_REQUIRED` (400), `ALREADY_SETTLED` (409), `NOT_APPROVED` (409, supplier or invoice details on an order that is not yet approved), `CONFLICT` (409, other conflicts such as a disallowed status change), `PRODUCT_UNAVAILABLE` (409).
