// Battleground — main page (index.html): the fight flow and saving to the BattleDex.
// The BattleDex itself lives on battledex.html (see battledex.js).

import { saveRecentFight, loadRecentFight, stashPendingSave, takePendingSave } from "./storage.js";
import { isConfigured, getCurrentUser, onAuthChange, openSignIn, mountAccountButton } from "./auth.js";
import { saveFight, countFights } from "./battledex-db.js";

// ---------- Views ----------
const views = {
  input: document.getElementById("view-input"),
  loading: document.getElementById("view-loading"),
  result: document.getElementById("view-result"),
  error: document.getElementById("view-error"),
};

// Show exactly one view and hide all the others.
function showView(name) {
  for (const [key, el] of Object.entries(views)) {
    el.hidden = key !== name;
  }
}

// ---------- Elements ----------
const form = document.getElementById("fight-form");
const fighter1Input = document.getElementById("fighter-1");
const fighter2Input = document.getElementById("fighter-2");
const formMessage = document.getElementById("form-message");
const fightButton = form.querySelector("button[type=\"submit\"]");

const winnerNameEl = document.getElementById("result-title");
const reasoningEl = document.getElementById("result-reasoning");
const portrait1 = document.getElementById("portrait-1");
const portrait2 = document.getElementById("portrait-2");
const errorMessageEl = document.getElementById("error-message");

const saveButton = document.getElementById("save-btn");
const saveButtonText = saveButton.querySelector(".inscribe-text");
const rematchButton = document.getElementById("rematch-btn");
const saveMessage = document.getElementById("save-message");
const battledexCount = document.getElementById("battledex-count");

// The most recent successful fight. Also copied to sessionStorage so the
// BattleDex page can link back to it ("Back to recent fight").
let currentFight = null;

// ---------- Fight flow ----------
form.addEventListener("submit", (event) => {
  event.preventDefault();

  const fighter1 = fighter1Input.value.trim();
  const fighter2 = fighter2Input.value.trim();

  if (!fighter1 || !fighter2) {
    formMessage.textContent = "Hold, champion! It takes two to make a bout. Both challengers need a name before they enter the arena!";
    formMessage.hidden = false;
    return;
  }
  formMessage.hidden = true;

  runFight(fighter1, fighter2);
});

async function runFight(fighter1, fighter2) {
  fightButton.disabled = true;
  rematchButton.disabled = true;
  document.getElementById("loading-name-1").textContent = fighter1;
  document.getElementById("loading-name-2").textContent = fighter2;
  showView("loading");
  startLoadingMessages();

  try {
    const response = await fetch("/api/fight", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fighter1, fighter2 }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.error || "Somebody tripped over the arena's power cord! Dust yourself off and try again.");
    }

    showResult(fighter1, fighter2, data);
  } catch (error) {
    // fetch() itself throws a TypeError when the network is down.
    const message =
      error instanceof TypeError
        ? "The signal to the arena got knocked out cold! Check your connection and climb back in."
        : error.message;
    showError(message);
  } finally {
    stopLoadingMessages();
    fightButton.disabled = false;
    rematchButton.disabled = false;
  }
}

// ---------- Rotating loading messages ----------
const LOADING_MESSAGES = [
  "The oracle weighs strength, cunning and nerve…",
  "Sharpening the swords…",
  "Consulting the ancient scrolls…",
  "Raking the arena sand…",
  "Polishing the laurel wreaths…",
  "Bribing the referee with figs…",
  "Warming up the crowd…",
  "Oiling the arena gates…",
  "Sounding the trumpets…",
  "Grinding the painters' pigments…",
  "Stretching the hamstrings…",
  "Arguing over the rulebook…",
  "Casting the bones of destiny…",
  "Sweeping up the last bout's debris…",
  "Measuring the trash talk…",
];
const LOADING_INTERVAL_MS = 2500;
const loadingMessageEl = document.getElementById("loading-message");
let loadingTimer = null;
let lastLoadingIndex = -1;

function pickLoadingMessage() {
  // Random, but never the same phrase twice in a row.
  let index;
  do {
    index = Math.floor(Math.random() * LOADING_MESSAGES.length);
  } while (index === lastLoadingIndex);
  lastLoadingIndex = index;
  return LOADING_MESSAGES[index];
}

function startLoadingMessages() {
  stopLoadingMessages();
  loadingMessageEl.textContent = pickLoadingMessage();
  loadingMessageEl.classList.remove("is-fading");

  loadingTimer = setInterval(() => {
    // Fade out, swap the text, fade back in (see .loading-message in style.css).
    loadingMessageEl.classList.add("is-fading");
    setTimeout(() => {
      loadingMessageEl.textContent = pickLoadingMessage();
      loadingMessageEl.classList.remove("is-fading");
    }, 200);
  }, LOADING_INTERVAL_MS);
}

function stopLoadingMessages() {
  clearInterval(loadingTimer);
  loadingTimer = null;
}

function showResult(fighter1, fighter2, verdict) {
  currentFight = {
    fighter1,
    fighter2,
    winner: verdict.winner,
    winnerName: verdict.winnerName,
    reasoning: verdict.reasoning,
    imageA: verdict.imageA,
    imageB: verdict.imageB,
    saved: verdict.saved === true,
  };
  saveRecentFight(currentFight);

  // A new fight can be saved; a restored fight that was already saved can't be saved twice.
  setSaveButton(currentFight.saved ? "saved" : "ready");
  saveMessage.hidden = true;

  winnerNameEl.textContent = `${verdict.winnerName} triumphs`;
  reasoningEl.textContent = verdict.reasoning;

  portrait1.querySelector(".portrait-name").textContent = fighter1;
  portrait2.querySelector(".portrait-name").textContent = fighter2;
  renderPortraitImage(portrait1, verdict.imageA, fighter1);
  renderPortraitImage(portrait2, verdict.imageB, fighter2);
  // Winner gets the glowing frame and VICTOR badge; loser is greyed out and VANQUISHED (see style.css).
  portrait1.classList.toggle("portrait-winner", verdict.winner === "fighter1");
  portrait2.classList.toggle("portrait-winner", verdict.winner === "fighter2");
  portrait1.classList.toggle("portrait-loser", verdict.winner !== "fighter1");
  portrait2.classList.toggle("portrait-loser", verdict.winner !== "fighter2");

  showView("result");
}

// Show the fighter's art, or a placeholder explaining why there isn't any.
// image is { status: "ok", src } | { status: "moderation_blocked" } | { status: "failed" }
function renderPortraitImage(portrait, image, fighterName) {
  const frame = portrait.querySelector(".portrait-img");
  frame.replaceChildren();
  frame.classList.remove("is-placeholder");

  if (image?.status === "ok" && image.src) {
    const img = document.createElement("img");
    img.src = image.src;
    img.alt = `Art of ${fighterName}`;
    frame.append(img);
    return;
  }

  frame.classList.add("is-placeholder");
  frame.textContent =
    image?.status === "moderation_blocked"
      ? "The painter took one look, dropped the brush, and refused to paint this one!"
      : "This fighter's portrait got lost on the way to the arena!";
}

function showError(message) {
  errorMessageEl.textContent = message;
  showView("error");
}

// ---------- Back to the form ----------
function backToForm() {
  form.reset();
  showView("input");
  fighter1Input.focus();
}
document.getElementById("new-fight-btn").addEventListener("click", backToForm);
document.getElementById("back-btn").addEventListener("click", backToForm);

// Same two fighters, a fresh verdict and fresh portraits.
rematchButton.addEventListener("click", () => {
  if (!currentFight) return;
  fighter1Input.value = currentFight.fighter1;
  fighter2Input.value = currentFight.fighter2;
  runFight(currentFight.fighter1, currentFight.fighter2);
});

// ---------- Random matchup ----------
// Fills both names; the user still presses "Enter the arena".
const RANDOM_MATCHUPS = [
  ["Grizzly bear", "Silverback gorilla"],
  ["Medieval knight", "Samurai"],
  ["T-rex", "Megalodon"],
  ["100 ducks", "1 horse"],
  ["Viking", "Spartan"],
  ["Kraken", "Battleship"],
  ["A wizard", "A vending machine"],
  ["A T-rex", "A toaster"],
  ["Honey badger", "King cobra"],
  ["Pirate crew", "Ninja clan"],
];
let lastMatchupIndex = -1;

document.getElementById("random-btn").addEventListener("click", () => {
  let index;
  do {
    index = Math.floor(Math.random() * RANDOM_MATCHUPS.length);
  } while (index === lastMatchupIndex);
  lastMatchupIndex = index;

  [fighter1Input.value, fighter2Input.value] = RANDOM_MATCHUPS[index];
  formMessage.hidden = true;
  fightButton.focus();
});

document.getElementById("try-again-btn").addEventListener("click", () => {
  // Keep the names so the user can retry the same fight.
  showView("input");
  fightButton.focus();
});

// =====================================================================
// Saving to the BattleDex (storage helpers live in storage.js)
// =====================================================================

// Saved art is shrunk to fit this box: sharp on the cards, small in storage.
const SAVED_IMAGE_SIZE = 512;

// Shrink a data-URL image to fit SAVED_IMAGE_SIZE x SAVED_IMAGE_SIZE.
function downsizeImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, SAVED_IMAGE_SIZE / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);

      // Prefer WebP; browsers that can't encode WebP fall back to PNG, so use JPEG instead.
      let shrunk = canvas.toDataURL("image/webp", 0.85);
      if (!shrunk.startsWith("data:image/webp")) {
        shrunk = canvas.toDataURL("image/jpeg", 0.85);
      }
      resolve(shrunk);
    };
    img.onerror = () => reject(new Error("Could not load image to downsize."));
    img.src = src;
  });
}

async function shrinkForStorage(image) {
  if (image?.status !== "ok" || !image.src) {
    return { status: image?.status === "moderation_blocked" ? "moderation_blocked" : "failed" };
  }
  try {
    return { status: "ok", src: await downsizeImage(image.src) };
  } catch {
    return { status: "failed" };
  }
}

// "ready" | "saving" | "saved"
function setSaveButton(state) {
  saveButton.disabled = state !== "ready";
  saveButton.classList.toggle("is-saved", state === "saved");
  saveButtonText.textContent =
    state === "saved" ? "Inscribed in your BattleDex" : state === "saving" ? "Inscribing…" : "Inscribe in your BattleDex";
}

function showSaveMessage(text) {
  saveMessage.textContent = text;
  saveMessage.hidden = false;
}

// The fight as it gets saved: names, verdict and shrunk art.
async function prepareForSaving(fight) {
  const [imageA, imageB] = await Promise.all([shrinkForStorage(fight.imageA), shrinkForStorage(fight.imageB)]);
  return {
    fighter1: fight.fighter1,
    fighter2: fight.fighter2,
    winner: fight.winner,
    winnerName: fight.winnerName,
    reasoning: fight.reasoning,
    imageA,
    imageB,
  };
}

// Save `prepared` to the signed-in user's BattleDex and update the button for `fight`.
async function saveToAccount(fight, prepared) {
  setSaveButton("saving");
  try {
    await saveFight(prepared);
    fight.saved = true;
    saveRecentFight(fight);
    if (fight === currentFight) setSaveButton("saved");
    showSaveMessage("Carved into the hall of champions! A legend is preserved.");
    updateBattledexCount();
  } catch (error) {
    console.error("Saving the fight failed:", error);
    if (fight === currentFight) setSaveButton("ready");
    showSaveMessage("The stonemason dropped his chisel! The bout couldn't be inscribed. Try again in a moment.");
  }
}

saveButton.addEventListener("click", async () => {
  if (!currentFight) return;
  const fight = currentFight;

  if (!isConfigured) {
    showSaveMessage("The BattleDex vault isn't built yet (accounts aren't set up).");
    return;
  }

  setSaveButton("saving");
  const prepared = await prepareForSaving(fight);
  const user = await getCurrentUser();

  if (user) {
    await saveToAccount(fight, prepared);
    return;
  }

  // Signed out: keep the fight safe, sign in, and finish the save when they come back.
  setSaveButton("ready");
  if (!stashPendingSave(prepared)) {
    showSaveMessage("This browser has sealed its vaults, so the bout can't wait while you sign in.");
    return;
  }
  openSignIn({ reason: "Sign in to inscribe this bout. It'll be saved the moment you're back." });
});

// After signing in, save the fight that was waiting (if any) and show it.
async function finishPendingSave() {
  const pending = takePendingSave();
  if (!pending) return;

  // Show the waiting fight's result so the user sees what's being saved.
  if (!currentFight || currentFight.fighter1 !== pending.fighter1 || currentFight.fighter2 !== pending.fighter2) {
    showResult(pending.fighter1, pending.fighter2, pending);
  }
  await saveToAccount(currentFight, pending);
}

async function updateBattledexCount() {
  if (!isConfigured || !(await getCurrentUser())) {
    battledexCount.hidden = true;
    return;
  }
  try {
    battledexCount.textContent = String(await countFights());
    battledexCount.hidden = false;
  } catch (error) {
    console.error("Couldn't count saved fights:", error);
    battledexCount.hidden = true;
  }
}

// ---------- Restore the recent fight (linked from the BattleDex page) ----------
// battledex.html links to index.html#recent to jump back into the last fight.
if (location.hash === "#recent") {
  const recent = loadRecentFight();
  if (recent) {
    showResult(recent.fighter1, recent.fighter2, recent);
  }
  history.replaceState(null, "", location.pathname);
}

// ---------- Accounts ----------
mountAccountButton(document.getElementById("account-slot"));

getCurrentUser().then(async (user) => {
  if (user) await finishPendingSave();
  updateBattledexCount();
});

onAuthChange(async (user) => {
  if (user) await finishPendingSave();
  updateBattledexCount();
});
