// Entry point for the hosted web app (npm run build:web → dist-web/).
//
// Same app as the claude.ai artifact, built from the same
// magical-athlete-tracker.jsx. Storage:
//   - personal keys (saved games, history, settings) → this phone's localStorage
//   - shared keys (join codes, live race, bets) → Cloud Firestore, so
//     spectators on other phones see the race and their bets reach the host.
import React from "react";
import { createRoot } from "react-dom/client";
import App from "../magical-athlete-tracker.jsx";
import { createLocalStorageApi } from "./storage-local.js";
import { combineStorage, createFirebaseSharedStorage, loadFirebaseModules } from "./storage-shared-firebase.js";
import { appCheckSiteKey, firebaseConfig } from "./firebase-config.js";
import "./styles.css";

const personal = createLocalStorageApi();
// The smoke test sets this before the page loads: it has no internet, so it
// keeps shared keys on the device (two tabs then play host and spectator).
const shared =
  window.__MA_SHARED_BACKEND__ === "local"
    ? personal
    : createFirebaseSharedStorage({ config: firebaseConfig, loadFirebase: loadFirebaseModules, appCheckSiteKey });

window.storage = combineStorage(personal, shared);

// Firebase is downloaded only when spectator betting first starts. If an update
// was deployed while this page was open, the old copy of that file is gone, so
// the download fails ("check your connection", forever). Reload once to pick
// up the new version instead (#2). The game in progress is saved as you play
// and when the page is hidden, so "Continue your game" brings it back.
const CHUNK_RELOAD_KEY = "ma:chunk-reload-at";
window.addEventListener("vite:preloadError", (event) => {
  if (navigator.onLine === false) return; // genuinely offline: let it fail and retry later
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
  } catch {
    // sessionStorage blocked — fall through, one reload is still safe
  }
  if (Date.now() - last < 60000) return; // just reloaded for this: don't loop
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // ignore
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")).render(<App />);
