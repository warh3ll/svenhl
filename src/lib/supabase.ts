// The Supabase client for SVENHL Fantasy (docs/fantasy-plan.md). Only the fantasy pages import
// this, so the library stays out of the rest of the site's code.
//
// The publishable key is public: what the browser may read and do is set by the database's access
// rules. Without the two variables (e.g. local development without .env.local) there is no
// client, and the fantasy pages say so.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabase: SupabaseClient | null =
  url && publishableKey
    ? createClient(url, publishableKey, {
        auth: {
          // The sign-in link carries the session itself (implicit flow), so it works even when
          // it's opened on another device or browser than the one that asked for it.
          flowType: 'implicit',
          detectSessionInUrl: true,
          // Kept in the browser and renewed on its own, so users stay signed in
          persistSession: true,
          autoRefreshToken: true,
        },
      })
    : null;
