import { create } from 'zustand';
import { Alert } from 'react-native';
import { supabase } from '@/lib/supabase';
import { ROAST_PERSONALITIES } from '@/lib/constants';
import type { Roast, RoastGenerateRequest, RoastGenerateResponse } from '@/lib/types';

interface RoastState {
  roasts: Roast[];
  currentRoast: Roast | null;
  loading: boolean;
  error: string | null;
  generating: boolean;

  generateRoast: (params: RoastGenerateRequest) => Promise<{ error: string | null; roasts?: string[]; roast_id?: string; code?: string }>;
  loadHistory: (userId: string) => Promise<void>;
  selectRoast: (roastId: string, selected: string) => Promise<void>;
  deleteRoast: (roastId: string) => Promise<void>;
  clearCurrent: () => void;
}

function msg(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return 'An unexpected error occurred';
}

/**
 * Safely extract a user-facing error string from whatever the edge function
 * (or Supabase's own platform layer) puts in the `error` field of a failed
 * HTTP response body.
 *
 * Formats encountered in practice:
 *   • Our function:          { "error": "some message" }          → string
 *   • Supabase platform:     { "error": { "message": "...", "code": "..." } } → object
 *   • Supabase platform:     { "error": "Server error" }          → string
 *   • No error field / null: {}                                   → use fallback
 *   • Array or other:        { "error": [...] }                   → use fallback
 *
 * Never passes raw objects to Error() (which would produce "[object Object]").
 */
function parseErrorBody(errorField: unknown, fallback: string): string {
  if (typeof errorField === 'string' && errorField.length > 0) {
    return errorField;
  }
  if (
    errorField !== null &&
    typeof errorField === 'object' &&
    !Array.isArray(errorField) &&
    'message' in errorField
  ) {
    const m = (errorField as { message: unknown }).message;
    if (typeof m === 'string' && m.length > 0) {
      return m;
    }
  }
  // Unexpected shape — log in dev so we can diagnose new platform error formats.
  if (__DEV__ && errorField !== undefined && errorField !== null) {
    console.warn('[Roast] Unexpected error field shape:', JSON.stringify(errorField));
  }
  return fallback;
}

export const useRoastStore = create<RoastState>((set, get) => ({
  roasts: [],
  currentRoast: null,
  loading: false,
  error: null,
  generating: false,

  generateRoast: async (params) => {
    set({ generating: true, error: null });
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('You must be signed in to generate roasts.');

      const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL as string;
      const response = await fetch(`${supabaseUrl}/functions/v1/roast-generator`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(params),
      });

      // P5-4: parse body before checking status so we can inspect the code field
      const body: {
        roasts?: string[];
        roast_id?: string;
        error?: unknown;   // unknown — Supabase's platform layer can return an object here
        code?: string;
        required?: number;
        balance?: number;
      } = await response.json().catch(() => ({}));

      if (response.status === 402) {
        // Structured insufficient-credits response from the Edge Function
        return {
          error: parseErrorBody(body.error, 'Not enough credits.'),
          code: 'insufficient_credits',
        };
      }

      if (!response.ok) {
        // Attach any structured code from the Edge Function so callers can
        // route behaviour (e.g. image_policy_refusal fallback) without
        // string-matching error messages.
        const parsedCode = typeof body.code === 'string' && body.code.length > 0
          ? body.code
          : undefined;
        const err = new Error(
          parseErrorBody(body.error, `Roast generation failed (${response.status})`)
        ) as Error & { code?: string };
        if (parsedCode) err.code = parsedCode;
        throw err;
      }
      return { error: null, roasts: body.roasts, roast_id: body.roast_id };
    } catch (err) {
      const m = msg(err);
      set({ error: m });
      const errCode =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      return errCode ? { error: m, code: errCode } : { error: m };
    } finally {
      set({ generating: false });
    }
  },

  loadHistory: async (userId) => {
    set({ loading: true, error: null });
    try {
      const { data, error } = await supabase
        .from('roasts')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      set({ roasts: (data ?? []) as Roast[] });
    } catch (err) {
      set({ error: msg(err) });
    } finally {
      set({ loading: false });
    }
  },

  selectRoast: async (roastId, selected) => {
    try {
      const { error } = await supabase
        .from('roasts')
        .update({ selected_roast: selected })
        .eq('id', roastId);
      if (error) throw error;
      const updated = get().roasts.map((r) =>
        r.id === roastId ? { ...r, selected_roast: selected } : r
      );
      set({ roasts: updated });
    } catch (err) {
      Alert.alert('Error', 'Could not save your roast selection.');
      console.warn('[Roast] select failed:', msg(err));
    }
  },

  deleteRoast: async (roastId) => {
    // Read image_path from local store before the DB row is gone.
    // The path is in the format '<user_id>/<timestamp>.<ext>' — we only
    // delete it if it was created by the authenticated user (enforced by the
    // roast_images_delete_own RLS policy on the bucket; we do not validate
    // it here because the value comes from our own Supabase DB, not user input).
    const roast = get().roasts.find((r) => r.id === roastId);
    const imagePath = roast?.image_path ?? null;

    try {
      // 1. Delete the database record first.
      const { error: dbErr } = await supabase.from('roasts').delete().eq('id', roastId);
      if (dbErr) throw dbErr;

      // 2. Update local state immediately — the DB delete succeeded.
      set({ roasts: get().roasts.filter((r) => r.id !== roastId) });

      // 3. If the roast had a photo, remove the storage object.
      //    A missing/already-deleted object is not an error (the DB row is gone).
      //    Storage failures are logged as warnings — the user's roast is already
      //    deleted from their history; a residual storage object does not block them.
      if (imagePath) {
        const { error: storageErr } = await supabase.storage
          .from('roast-images')
          .remove([imagePath]);
        if (storageErr) {
          // Not an error from the user's perspective — log for diagnostics only.
          console.warn(
            '[Roast] Storage object could not be removed after roast deletion.',
            { imagePath, error: storageErr.message }
          );
        }
      }
    } catch (err) {
      Alert.alert('Error', 'Could not delete roast.');
      console.warn('[Roast] delete failed:', msg(err));
    }
  },

  clearCurrent: () => set({ currentRoast: null, error: null }),
}));

export function useRoast() {
  return useRoastStore();
}

// Helper: get personality by id
export function getPersonality(id: string) {
  return ROAST_PERSONALITIES.find((p) => p.id === id) ?? ROAST_PERSONALITIES[0];
}
