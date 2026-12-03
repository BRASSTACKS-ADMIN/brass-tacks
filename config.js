// The app's contact inbox. Change it here (one place) if it ever moves.
// Used by the email fallback for "Update dealer" and "Suggest a dealer" (when the proxy can't deliver directly).
// Note: this is part of the app's code, so anyone who opens the app files can see it.
export const ADMIN_EMAIL = 'admin.brasstacks@gmail.com';
export const EMAILS = {
  dealerUpdates: ADMIN_EMAIL,      // "Update dealer" messages (shipping / FFL03 + COE corrections)
  dealerSuggestions: ADMIN_EMAIL,  // "Suggest a dealer" messages (new websites + experiences)
};

export const APP_VERSION = 'V. 1.0.100'; // change this with every update you push, so you can tell on the phone which version is running
export const TERMS_VERSION = '2026-12-02'; // change this date whenever Terms/Privacy change materially and people will be asked to agree again
export const SPLASH_MS = 2200; // how long the logo + "Welcome" shows on open when no PIN is set

// Where the hourly price files live (folder with index.json + one file per caliber). A relative path means "next to the app",
// which is where the automatic publisher puts them. Set to '' to turn the saved-prices feature off.
export const DATA_BASE = './data/';
