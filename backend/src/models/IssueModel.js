import mongoose from "mongoose";

/**
 * Something a kitchen tells the office that is not a delivery problem or a usage correction (those have their own
 * records): damaged stock found in the kitchen or store, a message or complaint, or a piece of equipment that needs
 * repair. One status line for all three: open -> acknowledged ("being looked at") -> resolved, or open -> resolved.
 * A resolved issue is never reopened. `trail` is append-only: every step with who did it. Damaged stock is a record
 * only; stock changes stay a separate adjustment so nothing is counted twice.
 */
export const ISSUE_KINDS = ["damaged_stock", "message", "equipment"];
export const ISSUE_STATUSES = ["open", "acknowledged", "resolved"];

const lineSchema = new mongoose.Schema({
  stockItemId: { type: mongoose.Schema.Types.ObjectId, ref: "StockItem", required: true },
  qtyBaseUnit: { type: Number, required: true, min: 0 },
}, { _id: false });

const trailSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  byName: { type: String, default: "" },
  action: { type: String, enum: ["raised", "acknowledged", "answered"], required: true },
  note: { type: String, default: "" },
}, { _id: false });

// Every "tell them on WhatsApp" tap, recorded before WhatsApp opens: the kitchen telling the office (stage "raised"), or the
// office telling the kitchen it was seen ("raised") or the answer ("answered"). Append-only; one per side and stage.
const whatsappSchema = new mongoose.Schema({
  side: { type: String, enum: ["kitchen", "office"], required: true },
  stage: { type: String, enum: ["raised", "answered"], required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  byName: { type: String, default: "" },
  at: { type: Date, required: true },
}, { _id: false });

const issueSchema = new mongoose.Schema({
  number: { type: Number, required: true, unique: true },
  kind: { type: String, enum: ISSUE_KINDS, required: true },
  category: { type: String, required: true },
  godownId: { type: mongoose.Schema.Types.ObjectId, ref: "Godown", required: true },
  raisedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  raisedByName: { type: String, default: "" }, // copied when raised, so a renamed person does not rewrite history
  note: { type: String, trim: true, required: true, minlength: 10, maxlength: 1000 },
  photoUrl: { type: String, default: "" },
  items: { type: [lineSchema], default: [] }, // damaged stock: what was damaged
  equipmentName: { type: String, trim: true, default: "", maxlength: 100 }, // equipment: which one ("Walk-in fridge")
  status: { type: String, enum: ISSUE_STATUSES, default: "open" },
  acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  acknowledgedByName: { type: String, default: "" },
  acknowledgedAt: { type: Date, default: null },
  answer: { type: String, trim: true, default: "", maxlength: 500 }, // what was done; the kitchen reads these exact words
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  resolvedByName: { type: String, default: "" },
  resolvedAt: { type: Date, default: null },
  trail: { type: [trailSchema], default: [] },
  whatsapp: { type: [whatsappSchema], default: [] },
}, { timestamps: true });

issueSchema.index({ kind: 1, status: 1, createdAt: -1 });
issueSchema.index({ godownId: 1, createdAt: -1 });

export const Issue = mongoose.model("Issue", issueSchema);
