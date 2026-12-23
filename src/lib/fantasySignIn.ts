// Whether this browser is signed in to SVENHL Fantasy, for the header's account button. It reads
// the session the Supabase library keeps in localStorage, so the header doesn't load the library
// on every page (only the fantasy pages do, src/lib/supabase.ts).
import { useEffect, useState } from 'react';

// supabase-js stores the session under sb-<project ref>-auth-token
const storageKey = (() => {
  try {
    return `sb-${new URL(import.meta.env.VITE_SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
  } catch {
    return null;
  }
})();

const CHANGED = 'svenhl:fantasy-sign-in';

const hasStoredSession = () => {
  if (!storageKey) return false;
  try {
    return localStorage.getItem(storageKey) !== null;
  } catch {
    return false;
  }
};

/** Tells the header that the user signed in or out on this tab (src/hooks/useSession.ts) */
export const announceSignInChange = () => {
  // After supabase-js has written or removed the stored session
  setTimeout(() => window.dispatchEvent(new Event(CHANGED)), 0);
};

/** True when a sign-in is stored. False until mounted, like the prerendered pages. */
export function useStoredSignIn() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    const update = () => setSignedIn(hasStoredSession());
    update();
    window.addEventListener(CHANGED, update);
    // Sign-in or sign-out in another tab
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(CHANGED, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return signedIn;
}
