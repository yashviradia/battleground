// Battleground — browser storage, used by both index.html and battledex.html.
// The real BattleDex now lives in Supabase (see battledex-db.js). What stays here:
// the old local BattleDex (only read to import it into an account), the fight waiting
// to be saved while its owner signs in, and the recent fight for this tab.

// ---------- Old local BattleDex (localStorage), kept only for the one-time import ----------
const STORAGE_KEY = "battleground.battledex.v1";

// Saved fight shape:
// { id, savedAt, fighter1, fighter2, winner, winnerName, reasoning, imageA, imageB }
// where imageA / imageB are { status: "ok", src } | { status: "moderation_blocked" } | { status: "failed" }

export function loadFights() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const fights = raw ? JSON.parse(raw) : [];
    return Array.isArray(fights) ? fights : [];
  } catch {
    // Storage blocked (e.g. some private modes) or corrupted data: start empty.
    return [];
  }
}

// Returns "ok", "full" (quota exceeded) or "unavailable".
export function storeFights(fights) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fights));
    return "ok";
  } catch (error) {
    const isQuota =
      error instanceof DOMException &&
      (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED");
    return isQuota ? "full" : "unavailable";
  }
}

export function clearLocalFights() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: nothing to clear.
  }
}

// ---------- One-time import offer: remembers who said "not now" ----------
const IMPORT_DECLINED_KEY = "battleground.importDeclined.v1";

export function isImportDeclined(userId) {
  try {
    return localStorage.getItem(IMPORT_DECLINED_KEY) === userId;
  } catch {
    return false;
  }
}

export function declineImport(userId) {
  try {
    localStorage.setItem(IMPORT_DECLINED_KEY, userId);
  } catch {
    // Storage blocked: the offer will just show again next time.
  }
}

// ---------- Fight waiting to be saved while its owner signs in (localStorage) ----------
// localStorage, not sessionStorage, because a magic link may open in a new tab.
const PENDING_SAVE_KEY = "battleground.pendingSave.v1";
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Returns true if the fight was stashed.
export function stashPendingSave(fight) {
  try {
    localStorage.setItem(PENDING_SAVE_KEY, JSON.stringify({ stashedAt: Date.now(), fight }));
    return true;
  } catch {
    return false;
  }
}

// Returns the waiting fight (and forgets it), or null if there's none or it's over a day old.
export function takePendingSave() {
  try {
    const raw = localStorage.getItem(PENDING_SAVE_KEY);
    localStorage.removeItem(PENDING_SAVE_KEY);
    if (!raw) return null;
    const { stashedAt, fight } = JSON.parse(raw);
    return Date.now() - stashedAt < PENDING_MAX_AGE_MS ? fight : null;
  } catch {
    return null;
  }
}

// ---------- Recent fight (sessionStorage, this browser tab only) ----------
// Lets the BattleDex page link back to the last fight's result.
const RECENT_KEY = "battleground.recentFight.v1";

export function saveRecentFight(fight) {
  try {
    sessionStorage.setItem(RECENT_KEY, JSON.stringify(fight));
  } catch {
    // Too big or storage blocked: "Back to recent fight" just won't be offered.
  }
}

export function loadRecentFight() {
  try {
    const raw = sessionStorage.getItem(RECENT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
