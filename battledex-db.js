// Battleground — the signed-in user's BattleDex in Supabase.
// Rows live in the `fights` table and art in the private `fight-art` bucket
// (see supabase/schema.sql). Row-level security keeps every user to their own data.
//
// A fight in the app has this shape (same as the old localStorage one):
// { id, savedAt, fighter1, fighter2, winner, winnerName, reasoning, imageA, imageB }
// where imageA / imageB are { status: "ok", src, path? } | { status: "moderation_blocked" } | { status: "failed" }

import { getClient } from "./auth.js";

const BUCKET = "fight-art";
const SIGNED_URL_SECONDS = 60 * 60;

async function requireClientAndUser() {
  const client = await getClient();
  if (!client) throw new Error("Accounts are unavailable.");
  const { data } = await client.auth.getSession();
  const user = data.session?.user;
  if (!user) throw new Error("Not signed in.");
  return { client, user };
}

// Turn a data URL into a Blob for upload.
async function dataUrlToBlob(dataUrl) {
  const response = await fetch(dataUrl);
  return response.blob();
}

function cleanStatus(image) {
  return image?.status === "moderation_blocked" ? "moderation_blocked" : "failed";
}

// Upload one fighter's art. Returns { status, path } for the database row.
async function uploadImage(client, folder, letter, image) {
  if (image?.status !== "ok" || !image.src) return { status: cleanStatus(image), path: null };

  const blob = await dataUrlToBlob(image.src);
  const extension = blob.type === "image/jpeg" ? "jpg" : "webp";
  const path = `${folder}/${letter}.${extension}`;
  const { error } = await client.storage.from(BUCKET).upload(path, blob, {
    contentType: blob.type || "image/webp",
    upsert: true,
  });
  if (error) throw error;
  return { status: "ok", path };
}

// Save a fight. Images must already be shrunk data URLs. Pass savedAt to keep an old date (imports).
export async function saveFight(fight) {
  const { client, user } = await requireClientAndUser();
  const id = crypto.randomUUID();
  const folder = `${user.id}/${id}`;

  const [imageA, imageB] = await Promise.all([
    uploadImage(client, folder, "a", fight.imageA),
    uploadImage(client, folder, "b", fight.imageB),
  ]);

  const row = {
    id,
    user_id: user.id,
    fighter1: fight.fighter1,
    fighter2: fight.fighter2,
    winner: fight.winner,
    winner_name: fight.winnerName ?? (fight.winner === "fighter1" ? fight.fighter1 : fight.fighter2),
    reasoning: fight.reasoning,
    image_a_status: imageA.status,
    image_a_path: imageA.path,
    image_b_status: imageB.status,
    image_b_path: imageB.path,
  };
  if (fight.savedAt) row.saved_at = fight.savedAt;

  const { error } = await client.from("fights").insert(row);
  if (error) {
    // Don't leave orphaned art behind.
    const paths = [imageA.path, imageB.path].filter(Boolean);
    if (paths.length) await client.storage.from(BUCKET).remove(paths);
    throw error;
  }
  return id;
}

// All of the user's fights, newest first, with signed URLs for the art.
export async function listFights() {
  const { client } = await requireClientAndUser();
  const { data: rows, error } = await client
    .from("fights")
    .select("*")
    .order("saved_at", { ascending: false });
  if (error) throw error;

  const paths = rows.flatMap((row) => [row.image_a_path, row.image_b_path]).filter(Boolean);
  const urls = new Map();
  if (paths.length) {
    const { data: signed, error: signError } = await client.storage
      .from(BUCKET)
      .createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (signError) console.error("Could not sign art URLs:", signError);
    for (const item of signed ?? []) {
      if (item.signedUrl) urls.set(item.path, item.signedUrl);
    }
  }

  const toImage = (status, path) =>
    status === "ok" && urls.has(path) ? { status, src: urls.get(path), path } : { status: status === "ok" ? "failed" : status, path };

  return rows.map((row) => ({
    id: row.id,
    savedAt: row.saved_at,
    fighter1: row.fighter1,
    fighter2: row.fighter2,
    winner: row.winner,
    winnerName: row.winner_name,
    reasoning: row.reasoning,
    imageA: toImage(row.image_a_status, row.image_a_path),
    imageB: toImage(row.image_b_status, row.image_b_path),
  }));
}

export async function countFights() {
  const { client } = await requireClientAndUser();
  const { count, error } = await client.from("fights").select("id", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}

export async function deleteFight(fight) {
  const { client } = await requireClientAndUser();
  const { error } = await client.from("fights").delete().eq("id", fight.id);
  if (error) throw error;

  const paths = [fight.imageA?.path, fight.imageB?.path].filter(Boolean);
  if (paths.length) {
    const { error: removeError } = await client.storage.from(BUCKET).remove(paths);
    // The fight is gone either way; leftover art is only wasted space.
    if (removeError) console.error("Could not delete fight art:", removeError);
  }
}
