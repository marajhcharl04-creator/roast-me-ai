import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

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

// ─── Secure storage adapter ───────────────────────────────────────────────────
// expo-secure-store keys must be <= 255 chars and must not contain special chars.
// Supabase auth keys can exceed that so we hash them with a simple prefix.
function sanitizeKey(key: string): string {
  // Replace any character that isn't alphanumeric, dash, or underscore
  return key.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 255);
}

const ExpoSecureStoreAdapter = {
  getItem: async (key: string): Promise<string | null> => {
    return SecureStore.getItemAsync(sanitizeKey(key));
  },
  setItem: async (key: string, value: string): Promise<void> => {
    await SecureStore.setItemAsync(sanitizeKey(key), value);
  },
  removeItem: async (key: string): Promise<void> => {
    await SecureStore.deleteItemAsync(sanitizeKey(key));
  },
};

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
      storage: Platform.OS === 'web' ? WebStorageAdapter : ExpoSecureStoreAdapter,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web',
    },
    // React Native provides a native WebSocket globally — Supabase Realtime
    // picks it up automatically. No transport option is needed here.
    //
    // The 'ws' package previously passed here for Node.js SSR (web export)
    // caused Metro to bundle ws → stream (a Node.js built-in) into the
    // native Android bundle, breaking the build.
    //
    // The web static export SSR issue is handled separately via
    // supabase.web.ts (platform-specific module) if needed, keeping
    // Node.js dependencies out of the native bundle entirely.
  }
);
