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
