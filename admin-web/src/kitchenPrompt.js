import { api } from "./api.js";
import { ALL_KITCHENS, getSelectedKitchen } from "./kitchenScope.js";

/* "Which kitchen is this for?" Copied from HungerHunt's registerSchoolPrompt / SchoolRequiredPrompt.
   A job that belongs to one kitchen (record usage, ask for supplies...) needs to know which. With one kitchen chosen in
   the side menu the job goes to it. While every kitchen is shown there is nobody to assume, so the prompt asks. The layout
   mounts KitchenRequiredPrompt, which registers the handler here; it resolves with the chosen kitchen id, or null if the
   person backs out. With no prompt mounted (the login page) there is nobody to ask. */
let promptHandler = null;

export const registerKitchenPrompt = (handler) => { promptHandler = handler; };

/** The kitchen a job is for: the one chosen in the side menu, else the answer to the prompt. null means "backed out: do nothing". */
export const kitchenForJob = async () => {
  const picked = getSelectedKitchen();
  if (picked !== ALL_KITCHENS) return picked;
  return promptHandler ? promptHandler() : null;
};

/** Like kitchenForJob, but with the kitchen's name for the popup that follows: { _id, name }, or null if the person backed out. */
export const jobKitchen = async () => {
  const kitchenId = await kitchenForJob();
  if (!kitchenId) return null;
  let name = "";
  try { name = ((await api.get("/inventory/godowns")).data || []).find((row) => String(row._id) === kitchenId)?.name || ""; } catch { /* the popup still says "this kitchen" */ }
  return { _id: kitchenId, name: name || "this kitchen" };
};
