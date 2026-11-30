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

  generateRoast: (params: RoastGenerateRequest) => Promise<{ error: string | null; roasts?: string[]; roast_id?: string }>;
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

      if (response.status === 402) {
        throw new Error('Not enough credits. Upgrade to Pro or wait for your credits to reset.');
      }

      const body: { roasts?: string[]; roast_id?: string; error?: string } = await response.json();
      if (!response.ok) {
        throw new Error(body.error ?? `Roast generation failed (${response.status})`);
      }
      return { error: null, roasts: body.roasts, roast_id: body.roast_id };
    } catch (err) {
      const m = msg(err);
      set({ error: m });
      return { error: m };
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
    try {
      const { error } = await supabase.from('roasts').delete().eq('id', roastId);
      if (error) throw error;
      set({ roasts: get().roasts.filter((r) => r.id !== roastId) });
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
