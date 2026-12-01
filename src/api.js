// Data layer: every Supabase call the app makes for listings, claims and photos.
// Access rules live in the database (supabase/migrations); this file only shapes requests.
import { supabase } from "./supabase";

const BUCKET = "item-photos";

const photoUrl = (path) =>
  path ? supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : "";

// Database row -> the item shape the UI uses.
const fromRow = (r) => ({
  id: r.id,
  ref: r.ref,
  ownerId: r.owner_id,
  type: r.type,
  status: r.status,
  title: r.title,
  category: r.category,
  location: r.location,
  pickup: r.pickup || "",
  date: r.date,
  by: r.reporter_name || "",
  note: r.note || "",
  value: r.value,
  reward: r.reward,
  image: photoUrl(r.image_path),
  imagePath: r.image_path,
});

const fail = (error, fallback) => {
  const err = new Error(error?.message || fallback);
  err.cause = error;
  throw err;
};

export async function fetchItems() {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .order("date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) fail(error, "Could not load the board.");
  return data.map(fromRow);
}

// Resize to at most 1600px and re-encode as JPEG. Re-encoding through a canvas also strips
// EXIF metadata, which on phone photos often includes the GPS position where it was taken.
export function shrinkImage(file, maxSide = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not process the photo."))),
        "image/jpeg",
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file doesn't look like an image."));
    };
    img.src = url;
  });
}

export async function createListing(form, userId) {
  let imagePath = null;
  if (form.imageBlob) {
    imagePath = `${userId}/${crypto.randomUUID()}.jpg`;
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(imagePath, form.imageBlob, { contentType: "image/jpeg" });
    if (error) fail(error, "Photo upload failed.");
  }

  const { data, error } = await supabase.rpc("create_listing", {
    p_type: form.type,
    p_title: form.title.trim(),
    p_category: form.category,
    p_location: form.location.trim(),
    p_pickup: form.pickup.trim(),
    p_date: form.date,
    p_reporter_name: form.by.trim(),
    p_note: form.note.trim(),
    p_value: Number(form.value) || 0,
    p_reward: Number(form.reward) || 0,
    p_image_path: imagePath,
    p_contact: form.contact.trim(),
    p_verification_question: form.securityQ.trim(),
  });
  if (error) {
    if (imagePath) await supabase.storage.from(BUCKET).remove([imagePath]);
    fail(error, "Could not post the listing.");
  }
  return fromRow(data);
}

export async function getVerificationQuestion(itemId) {
  const { data, error } = await supabase.rpc("get_verification_question", { p_item_id: itemId });
  if (error) fail(error, "Could not load the verification question.");
  return data;
}

// The signed-in user's own claim on an item, or null.
export async function getMyClaim(itemId, userId) {
  const { data, error } = await supabase
    .from("claims")
    .select("*")
    .eq("item_id", itemId)
    .eq("claimant_id", userId)
    .maybeSingle();
  if (error) fail(error, "Could not load your claim.");
  return data;
}

export async function submitClaim(itemId, { answer, name, contact }) {
  const { data, error } = await supabase
    .from("claims")
    .insert({ item_id: itemId, answer: answer.trim(), claimant_name: name, claimant_contact: contact.trim() || null })
    .select()
    .single();
  if (error) {
    if (error.code === "23505") fail(error, "You have already sent a claim for this item.");
    fail(error, "Could not send your claim.");
  }
  return data;
}

export async function withdrawClaim(claimId) {
  const { error } = await supabase.from("claims").delete().eq("id", claimId);
  if (error) fail(error, "Could not withdraw the claim.");
}

// All claims on an item (only returns rows for the item's reporter).
export async function getClaimsForItem(itemId) {
  const { data, error } = await supabase
    .from("claims")
    .select("*")
    .eq("item_id", itemId)
    .order("created_at", { ascending: true });
  if (error) fail(error, "Could not load claims.");
  return data;
}

export async function decideClaim(claimId, approve) {
  const { data, error } = await supabase.rpc("decide_claim", { p_claim_id: claimId, p_approve: approve });
  if (error) fail(error, "Could not update the claim.");
  return data;
}

// Reporter's contact; null unless the caller is the reporter or an approved claimant.
export async function getItemContact(itemId) {
  const { data, error } = await supabase.rpc("get_item_contact", { p_item_id: itemId });
  if (error) fail(error, "Could not load the contact.");
  return data;
}

export async function markReturned(itemId) {
  const { data, error } = await supabase.rpc("mark_returned", { p_item_id: itemId });
  if (error) fail(error, "Could not close the ticket.");
  return fromRow(data);
}
