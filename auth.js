// Battleground — accounts: the Supabase client, the sign-in dialog, and the account button.
// Shared by index.html and battledex.html.
//
// Sign-in methods: Google, or a magic link sent by email. No passwords.
// Supabase uses the PKCE flow: after signing in, the browser comes back with ?code=... in the URL,
// which the client swaps for a session on load.

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";

const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

export const isConfigured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);

// Loaded lazily so a blocked CDN or missing config never breaks the fight itself.
// Resolves to the Supabase client, or null when accounts are unavailable.
const clientPromise = (async () => {
  if (!isConfigured) return null;
  try {
    const { createClient } = await import(SUPABASE_CDN);
    return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true },
    });
  } catch (error) {
    console.error("Could not load Supabase:", error);
    return null;
  }
})();

export function getClient() {
  return clientPromise;
}

// Error from the sign-in redirect (e.g. an expired magic link), read before the URL is cleaned.
const redirectError = new URLSearchParams(location.search).get("error_description");

// The signed-in user right now, kept up to date as people sign in and out.
let liveUser = null;
const listeners = new Set();

// Resolves once any sign-in redirect has been handled. Returns the signed-in user, or null.
const readyPromise = (async () => {
  const client = await clientPromise;
  let user = null;
  if (client) {
    const { data } = await client.auth.getSession();
    user = data.session?.user ?? null;
  }
  // Remove ?code=... / ?error=... left by the sign-in redirect.
  const params = new URLSearchParams(location.search);
  if (["code", "error", "error_description", "error_code"].some((key) => params.has(key))) {
    history.replaceState(null, "", location.pathname + location.hash);
  }
  liveUser = user;
  return user;
})();

clientPromise.then(async (client) => {
  if (!client) return;
  await readyPromise;
  client.auth.onAuthStateChange((_event, session) => {
    const user = session?.user ?? null;
    if ((user?.id ?? null) === (liveUser?.id ?? null)) return; // token refreshes etc.
    liveUser = user;
    // Supabase recommends not awaiting other client calls inside this callback, so defer.
    setTimeout(() => listeners.forEach((callback) => callback(user)), 0);
  });
});

// Resolves to the signed-in user, or null. Waits for any sign-in redirect to finish first.
export async function getCurrentUser() {
  await readyPromise;
  return liveUser;
}

// Calls callback(user | null) whenever someone signs in or out (not for the initial state).
export function onAuthChange(callback) {
  listeners.add(callback);
}

export async function signOut() {
  const client = await clientPromise;
  await client?.auth.signOut();
}

// =====================================================================
// Sign-in dialog
// =====================================================================

let dialog = null;

function buildDialog() {
  dialog = document.createElement("dialog");
  dialog.className = "signin marble";
  dialog.setAttribute("aria-labelledby", "signin-title");
  dialog.innerHTML = `
    <form method="dialog" class="signin-close-row">
      <button type="submit" class="signin-close" aria-label="Close">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>
      </button>
    </form>
    <p class="oracle-label">JOIN THE ARENA</p>
    <h2 id="signin-title" class="signin-title">Sign in</h2>
    <p class="signin-why"></p>

    <div class="signin-methods">
      <button type="button" class="btn btn-bronze signin-google">CONTINUE WITH GOOGLE</button>
      <p class="signin-or"><span>or</span></p>
      <form class="signin-email">
        <label for="signin-email-input">EMAIL A MAGIC LINK</label>
        <input id="signin-email-input" type="email" required autocomplete="email" placeholder="you@example.com">
        <button type="submit" class="btn btn-outline">SEND MAGIC LINK</button>
      </form>
    </div>

    <div class="signin-account" hidden>
      <button type="button" class="btn btn-outline signin-signout">SIGN OUT</button>
    </div>

    <p class="signin-status" role="status" hidden></p>
  `;
  document.body.append(dialog);

  dialog.querySelector(".signin-google").addEventListener("click", async () => {
    const client = await clientPromise;
    if (!client) return showStatus(unavailableMessage(), true);
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: dialog.dataset.redirectTo },
    });
    if (error) showStatus("The gatekeeper turned you away: " + error.message, true);
  });

  dialog.querySelector(".signin-email").addEventListener("submit", async (event) => {
    event.preventDefault();
    const client = await clientPromise;
    if (!client) return showStatus(unavailableMessage(), true);

    const input = dialog.querySelector("#signin-email-input");
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    const { error } = await client.auth.signInWithOtp({
      email: input.value.trim(),
      options: { emailRedirectTo: dialog.dataset.redirectTo },
    });
    button.disabled = false;

    if (error) {
      showStatus("The messenger couldn't deliver it: " + error.message, true);
    } else {
      showStatus(`A messenger is racing to ${input.value.trim()}! Open the link in this browser to enter.`);
    }
  });

  dialog.querySelector(".signin-signout").addEventListener("click", async () => {
    await signOut();
    dialog.close();
  });
}

function unavailableMessage() {
  return isConfigured
    ? "The arena gates are jammed (couldn't reach the account service). Try again in a moment."
    : "Accounts aren't set up yet. Add the Supabase settings in config.js.";
}

function showStatus(text, isError = false) {
  const status = dialog.querySelector(".signin-status");
  status.textContent = text;
  status.classList.toggle("is-error", isError);
  status.hidden = false;
}

// Open the sign-in dialog. `reason` explains why sign-in is needed;
// `redirectTo` is where the browser lands afterwards (default: this page).
export function openSignIn({ reason = "", redirectTo = location.origin + location.pathname } = {}) {
  if (!dialog) buildDialog();
  dialog.dataset.redirectTo = redirectTo;
  dialog.querySelector(".oracle-label").textContent = "JOIN THE ARENA";
  dialog.querySelector(".signin-title").textContent = "Sign in";
  dialog.querySelector(".signin-why").textContent =
    reason || "Sign in to keep your BattleDex safe and see it on every device.";
  dialog.querySelector(".signin-methods").hidden = false;
  dialog.querySelector(".signin-account").hidden = true;
  dialog.querySelector(".signin-status").hidden = true;
  dialog.showModal();
}

function openAccount(user) {
  if (!dialog) buildDialog();
  dialog.querySelector(".oracle-label").textContent = "YOUR ACCOUNT";
  dialog.querySelector(".signin-title").textContent = "Champion's seal";
  dialog.querySelector(".signin-why").textContent = `Signed in as ${user.email ?? "a mystery champion"}.`;
  dialog.querySelector(".signin-methods").hidden = true;
  dialog.querySelector(".signin-account").hidden = false;
  dialog.querySelector(".signin-status").hidden = true;
  dialog.showModal();
}

// Show a sign-in redirect error (e.g. expired magic link) once the page loads.
if (redirectError) {
  readyPromise.then(() => {
    openSignIn();
    showStatus(`The gate wouldn't open: ${redirectError}. Try signing in again.`, true);
  });
}

// =====================================================================
// Account button: "SIGN IN" when signed out, the user's initial when signed in
// =====================================================================

export async function mountAccountButton(slot) {
  if (!isConfigured) return; // accounts switched off: show nothing

  function render(user) {
    const button = document.createElement("button");
    button.type = "button";
    if (user) {
      button.className = "icon-btn account-btn";
      button.textContent = (user.email ?? "?").charAt(0).toUpperCase();
      button.setAttribute("aria-label", `Account: ${user.email ?? "signed in"}`);
      button.title = user.email ?? "";
      button.addEventListener("click", () => openAccount(user));
    } else {
      button.className = "btn btn-outline btn-small";
      button.textContent = "SIGN IN";
      button.addEventListener("click", () => openSignIn());
    }
    slot.replaceChildren(button);
  }

  render(await getCurrentUser());
  onAuthChange(render);
}
