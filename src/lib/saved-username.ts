/**
 * Browser-only storage for the optional GitHub username on /me. The username
 * never leaves the browser except as the path of /api/profile/{username}.
 */

export const SAVED_USERNAME_KEY = "issuescout:github-username";

const listeners = new Set<() => void>();
/** Fallback when localStorage is unavailable (blocked, private mode). */
let memoryValue: string | null = null;

export function subscribeSavedUsername(cb: () => void): () => void {
  listeners.add(cb);
  if (typeof window !== "undefined") window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    if (typeof window !== "undefined") window.removeEventListener("storage", cb);
  };
}

export function getSavedUsername(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SAVED_USERNAME_KEY) || memoryValue;
  } catch {
    return memoryValue;
  }
}

export function setSavedUsername(username: string | null): void {
  memoryValue = username || null;
  try {
    if (username) window.localStorage.setItem(SAVED_USERNAME_KEY, username);
    else window.localStorage.removeItem(SAVED_USERNAME_KEY);
  } catch {
    // Storage blocked (private mode etc.): the page still works for this visit.
  }
  listeners.forEach((l) => l());
}
