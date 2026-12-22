/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Supabase project URL, for SVENHL Fantasy */
  readonly VITE_SUPABASE_URL?: string;
  /** Supabase publishable key (public) */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}
