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
  downgradeToFree: (userId: string) => Promise<{ error: string | null }>;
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

  // Calls the upgrade-subscription Edge Function.
  // In development (ALLOW_TEST_UPGRADES=true on the function), this grants
  // a 'dev_test' Pro subscription.  In production this path is blocked by
  // the Edge Function and the user must go through the payment flow.
  upgradeToPro: async (userId, plan) => {
    set({ loading: true, error: null });
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Not authenticated');

      const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL as string;
      const res = await fetch(`${supabaseUrl}/functions/v1/upgrade-subscription`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'upgrade', plan }),
      });

      const body: {
        error?: string;
        credits_remaining?: number;
        status?: string;
        upgrade_source?: string;
      } = await res.json();

      if (!res.ok) {
        // 403 means test upgrades are disabled (production mode)
        const m = res.status === 403
          ? 'Live payments are required to upgrade. Please use the payment flow.'
          : (body.error ?? `Upgrade failed (${res.status})`);
        throw new Error(m);
      }

      set({
        isPro: true,
        credits: body.credits_remaining ?? PRO_MONTHLY_CREDITS,
      });
      await get().checkStatus(userId);
      return { error: null };
    } catch (err) {
      const m = msg(err);
      set({ error: m });
      return { error: m };
    } finally {
      set({ loading: false });
    }
  },

  downgradeToFree: async (userId) => {
    set({ loading: true, error: null });
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Not authenticated');

      const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL as string;
      const res = await fetch(`${supabaseUrl}/functions/v1/upgrade-subscription`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'downgrade' }),
      });

      const body: { error?: string } = await res.json();
      if (!res.ok) throw new Error(body.error ?? `Downgrade failed (${res.status})`);

      set({ isPro: false });
      await get().checkStatus(userId);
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
