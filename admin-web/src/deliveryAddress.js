import api from "./api.js";

/** The delivery address saved under Settings › Office contact, or "" when none is saved or it cannot be read
    (an export still goes out without it). Every Excel the admin app builds prints it at the top. */
export const fetchDeliveryAddress = () =>
  api.get("/issues/office-contact").then(({ data }) => data?.deliveryAddress || "").catch(() => "");
