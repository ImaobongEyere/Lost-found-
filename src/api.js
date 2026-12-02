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
  date: r.date,
  by: r.reporter_name || "",
  note: r.note || "",
  value: r.value,
  reward: r.reward,
  image: photoUrl(r.image_path),
  imagePath: r.image_path,
  // Map position chosen by the reporter (rounded to ~100 m by the database); null for older listings.
  lat: r.lat ?? null,
  lng: r.lng ?? null,
  // Hidden after several reports, until reviewed. Only the reporter still sees it.
  hidden: !!r.hidden,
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
    p_lat: form.lat ?? null,
    p_lng: form.lng ?? null,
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

// Reporter's contact and pickup spot: { contact, pickup }, or null unless the caller is the
// reporter or a claimant the reporter approved.
export async function getHandoverDetails(itemId) {
  const { data, error } = await supabase.rpc("get_handover_details", { p_item_id: itemId });
  if (error) fail(error, "Could not load the contact.");
  return data?.[0] || null;
}

export async function markReturned(itemId) {
  const { data, error } = await supabase.rpc("mark_returned", { p_item_id: itemId });
  if (error) fail(error, "Could not close the ticket.");
  return fromRow(data);
}

/* ---------------------------------------------------------------- safety */

export const REPORT_REASONS = [
  { id: "scam", label: "Scam or asking for money" },
  { id: "offensive", label: "Offensive or abusive" },
  { id: "personal_info", label: "Shares someone's private information" },
  { id: "prohibited", label: "Prohibited or illegal item" },
  { id: "spam", label: "Spam, advert or duplicate" },
  { id: "other", label: "Something else" },
];

export async function reportListing(itemId, reason, details) {
  const { error } = await supabase.rpc("report_listing", {
    p_item_id: itemId,
    p_reason: reason,
    p_details: details?.trim() || null,
  });
  if (error) fail(error, "Could not send the report.");
}

// Permanently deletes the signed-in user. Their photos are removed from storage first (the
// database cannot delete storage files); listings, private details, claims and reports are then
// deleted by the database along with the account.
export async function deleteMyAccount(userId) {
  const { data: mine, error: listError } = await supabase
    .from("items")
    .select("image_path")
    .eq("owner_id", userId)
    .not("image_path", "is", null);
  if (listError) fail(listError, "Could not delete your account.");
  const paths = mine.map((r) => r.image_path).filter((p) => p.startsWith(`${userId}/`));
  if (paths.length) {
    const { error } = await supabase.storage.from(BUCKET).remove(paths);
    if (error) fail(error, "Could not delete your photos, so your account was not deleted. Please try again.");
  }
  const { error } = await supabase.rpc("delete_my_account");
  if (error) fail(error, "Could not delete your account.");
  await supabase.auth.signOut({ scope: "local" });
}

/* ---------------------------------------------------------------- place search */

// Free place search from OpenStreetMap data via Photon (photon.komoot.io), limited to Nigeria.
// Used only while a reporter types a location, debounced by the caller (fair-use public service).
const NIGERIA_BBOX = "2.6,4.2,14.7,13.95"; // min lon, min lat, max lon, max lat
const PHOTON_URL = "https://photon.komoot.io/api/";

export async function searchPlaces(query, signal) {
  const q = query.trim();
  if (q.length < 3) return [];
  const url = `${PHOTON_URL}?q=${encodeURIComponent(q)}&limit=6&lang=en&bbox=${NIGERIA_BBOX}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error("Place search is unavailable right now. Type the place and drop the pin by hand.");
  const json = await res.json();
  const seen = new Set();
  return (json.features || [])
    .map((f) => {
      const p = f.properties || {};
      const [lng, lat] = f.geometry?.coordinates || [];
      const area = [p.district || p.locality, p.city || p.county, p.state]
        .filter((x, i, a) => x && x !== p.name && a.indexOf(x) === i);
      const name = p.name || [p.housenumber, p.street].filter(Boolean).join(" ") || area.shift() || "";
      return { name, area: area.join(", "), label: [name, ...area].join(", "), lat, lng };
    })
    .filter((r) => r.name && Number.isFinite(r.lat) && Number.isFinite(r.lng))
    .filter((r) => (seen.has(r.label) ? false : seen.add(r.label)));
}
