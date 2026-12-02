import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import type { Profile, User } from '@/lib/types';

interface AuthState {
  user: User | null;
  profile: Profile | null;
  session: import('@supabase/supabase-js').Session | null;
  isGuest: boolean;
  loading: boolean;
  error: string | null;
  initialized: boolean;

  initialize: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, username: string) => Promise<{ error: string | null; needsLogin?: boolean }>;
  signOut: () => Promise<void>;
  continueAsGuest: () => void;
  exitGuest: () => void;
  loadProfile: (userId?: string) => Promise<void>;
}

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return 'An unexpected error occurred';
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  profile: null,
  session: null,
  isGuest: false,
  loading: false,
  error: null,
  initialized: false,

  initialize: async () => {
    set({ loading: true });
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;

      const session = data.session;
      const user: User | null = session?.user
        ? {
            id: session.user.id,
            email: session.user.email ?? '',
            created_at: session.user.created_at ?? new Date().toISOString(),
          }
        : null;

      set({ session, user });

      if (user) {
        await get().loadProfile(user.id);
      }

      // Listen for auth changes
      supabase.auth.onAuthStateChange((_event, newSession) => {
        const newUser: User | null = newSession?.user
          ? {
              id: newSession.user.id,
              email: newSession.user.email ?? '',
              created_at: newSession.user.created_at ?? new Date().toISOString(),
            }
          : null;
        set({ session: newSession, user: newUser });
        if (newUser) {
          get().loadProfile(newUser.id);
        } else {
          set({ profile: null });
        }
      });
    } catch (err) {
      set({ error: errorMessage(err) });
    } finally {
      set({ loading: false, initialized: true });
    }
  },

  signIn: async (email, password) => {
    set({ loading: true, error: null });
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return { error: null };
    } catch (err) {
      const msg = errorMessage(err);
      set({ error: msg });
      return { error: msg };
    } finally {
      set({ loading: false });
    }
  },

  signUp: async (email, password, username) => {
    set({ loading: true, error: null });
    try {
      // Ensure username is unique before signup
      const { data: existing } = await supabase
        .from('profiles')
        .select('username')
        .eq('username', username)
        .maybeSingle();
      if (existing) {
        throw new Error('Username already taken');
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { username, display_name: username },
        },
      });
      if (error) throw error;

      // If email confirmation required, session will be null
      if (data.user && !data.session) {
        return { error: null, needsLogin: true };
      }
      return { error: null };
    } catch (err) {
      const msg = errorMessage(err);
      set({ error: msg });
      return { error: msg };
    } finally {
      set({ loading: false });
    }
  },

  signOut: async () => {
    set({ loading: true });
    try {
      await supabase.auth.signOut();
    } finally {
      set({ user: null, profile: null, session: null, isGuest: false, loading: false });
    }
  },

  continueAsGuest: () => {
    set({ isGuest: true, initialized: true });
  },

  exitGuest: () => {
    set({ isGuest: false });
  },

  loadProfile: async (userId) => {
    const id = userId ?? get().user?.id;
    if (!id) return;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', id)
        .single();
      if (error) throw error;
      set({ profile: data as Profile });
    } catch (err) {
      console.warn('[Auth] Failed to load profile:', errorMessage(err));
    }
  },
}));

// Selector hook
export function useAuth() {
  return useAuthStore();
}
