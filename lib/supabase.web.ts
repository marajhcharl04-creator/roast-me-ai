/**
 * lib/supabase.web.ts — Web-platform Supabase client
 *
 * Metro resolves this file instead of supabase.ts when bundling for web.
 * It is functionally identical to supabase.ts with one addition:
 *
 *   During Expo's static web export the Supabase client is instantiated
 *   inside Metro's Node.js SSR renderer. Node 20 has no native WebSocket
 *   (added in Node 22), so @supabase/realtime-js throws at module load time.
 *
 *   We provide the 'ws' package as the realtime transport so the SSR pass
 *   completes without errors. In a real browser the transport option is
 *   ignored — the browser's native WebSocket is used instead.
 *
 * WHY THIS FILE EXISTS:
 *   Putting require('ws') in supabase.ts caused Metro to include the Node.js
 *   'ws' package (which imports 'stream', a Node built-in) in the Android
 *   bundle, breaking the native build. Splitting into a web-specific file
 *   keeps Node.js dependencies out of the native bundle entirely.
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL as string;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY as string;

if (!supabaseUrl || supabaseUrl === 'https://your-project.supabase.co' ||
    !supabaseAnonKey || supabaseAnonKey === 'your-anon-key') {
  const missing: string[] = [];
  if (!supabaseUrl || supabaseUrl === 'https://your-project.supabase.co') missing.push('EXPO_PUBLIC_SUPABASE_URL');
  if (!supabaseAnonKey || supabaseAnonKey === 'your-anon-key') missing.push('EXPO_PUBLIC_SUPABASE_ANON_KEY');
  throw new Error(
    `[Roast Me AI] Required environment variable(s) not set: ${missing.join(', ')}. ` +
    'Copy .env.example to .env.local and fill in your Supabase project credentials.'
  );
}

// ─── Web storage adapter (localStorage) ──────────────────────────────────────
const WebStorageAdapter = {
  getItem: (key: string): string | null => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(key);
  },
  setItem: (key: string, value: string): void => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, value);
  },
  removeItem: (key: string): void => {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
  },
};

export const supabase = createClient(
  supabaseUrl,
  supabaseAnonKey,
  {
    auth: {
      storage: WebStorageAdapter,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
    },
    // Provide 'ws' as the realtime transport for Node.js SSR (Expo static
    // web export). In a real browser this option is ignored.
    ...(typeof window === 'undefined' && typeof globalThis.WebSocket === 'undefined'
      ? { realtime: { transport: require('ws') } }
      : {}),
  }
);
