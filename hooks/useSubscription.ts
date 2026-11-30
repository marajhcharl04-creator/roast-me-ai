import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { PRO_MONTHLY_CREDITS, LOW_CREDITS_THRESHOLD, ROAST_COSTS } from '@/lib/constants';
import type { Subscription } from '@/lib/types';

interface SubscriptionState {
  subscription: Subscription | null;
  isPro: boolean;
  credits: number;
  loading: boolean;
  error: string | null;

  checkStatus: (userId: string) => Promise<void>;
  refreshCredits: (userId: string) => Promise<void>;
  useCredits: (amount: number) => { ok: boolean; remaining: number };
  canAfford: (cost: keyof typeof ROAST_COSTS) => boolean;
  upgradeToPro: (userId: string, plan: string) => Promise<{ error: string | null }>;
}

function msg(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return 'An unexpected error occurred';
}

export const useSubscriptionStore = create<SubscriptionState>((set, get) => ({
  subscription: null,
  isPro: false,
  credits: 0,
  loading: false,
  error: null,

  checkStatus: async (userId) => {
    set({ loading: true, error: null });
    try {
      const { data, error } = await supabase
        .from('subscriptions')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw error;
      const sub = (data ?? null) as Subscription | null;
      set({
        subscription: sub,
        isPro: sub?.status === 'pro',
        credits: sub?.credits_remaining ?? 0,
      });
    } catch (err) {
      set({ error: msg(err) });
    } finally {
      set({ loading: false });
    }
  },

  refreshCredits: async (userId) => {
    try {
      const { data, error } = await supabase.rpc('get_user_credits', { p_user_id: userId });
      if (error) throw error;
      set({ credits: typeof data === 'number' ? data : get().credits });
    } catch (err) {
      console.warn('[Subscription] refresh failed:', msg(err));
    }
  },

  // Client-side pre-check only — server (Edge Function) is the real enforcer.
  useCredits: (amount) => {
    const { credits } = get();
    if (credits < amount) {
      return { ok: false, remaining: credits };
    }
    const remaining = credits - amount;
    set({ credits: remaining });
    return { ok: true, remaining };
  },

  canAfford: (cost) => {
    return get().credits >= ROAST_COSTS[cost];
  },

  // Placeholder upgrade flow — in production this is driven by Google Play /
  // web payment webhooks which flip the subscription status server-side.
  upgradeToPro: async (userId, plan) => {
    set({ loading: true, error: null });
    try {
      const { data: existing, error: fetchErr } = await supabase
        .from('subscriptions')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();
      if (fetchErr) throw fetchErr;

      if (existing) {
        const { error } = await supabase
          .from('subscriptions')
          .update({
            status: 'pro',
            plan,
            credits_remaining: PRO_MONTHLY_CREDITS,
            credits_reset_at: new Date(
              new Date().setMonth(new Date().getMonth() + 1)
            ).toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', userId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('subscriptions').insert({
          user_id: userId,
          status: 'pro',
          plan,
          credits_remaining: PRO_MONTHLY_CREDITS,
          credits_reset_at: new Date(
            new Date().setMonth(new Date().getMonth() + 1)
          ).toISOString(),
        });
        if (error) throw error;
      }

      set({ isPro: true, credits: PRO_MONTHLY_CREDITS });
      return { error: null };
    } catch (err) {
      const m = msg(err);
      set({ error: m });
      return { error: m };
    } finally {
      set({ loading: false });
    }
  },
}));

export function useSubscription() {
  return useSubscriptionStore();
}

export function isLowCredits(credits: number): boolean {
  return credits < LOW_CREDITS_THRESHOLD;
}
