// ─── Core domain types for Roast Me AI ───────────────────────────────────────

export type SubscriptionStatus = 'free' | 'pro' | 'cancelled';
export type RoastType = 'photo' | 'text';
export type BattleStatus = 'pending' | 'active' | 'completed';
export type ReportStatus = 'pending' | 'reviewed' | 'dismissed';

// ─── Auth / Profiles ──────────────────────────────────────────────────────────
export interface User {
  id: string;
  email: string;
  created_at: string;
}

export interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  is_admin: boolean;
  is_banned: boolean;
  banned_reason: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Subscription ─────────────────────────────────────────────────────────────
export interface Subscription {
  id: string;
  user_id: string;
  status: SubscriptionStatus;
  plan: string;
  credits_remaining: number;
  credits_reset_at: string;
  stripe_customer_id: string | null;
  google_play_token: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Personalities ────────────────────────────────────────────────────────────
import type { ImageSourcePropType } from 'react-native';

export interface RoastPersonality {
  id: string;
  name: string;
  description: string;
  emoji: string;
  image: ImageSourcePropType;
  systemPrompt: string;
}

// ─── Roasts ───────────────────────────────────────────────────────────────────
export interface Roast {
  id: string;
  user_id: string;
  roast_type: RoastType;
  personality_id: string;
  intensity: number; // 1–5
  input_text: string | null;
  image_path: string | null;
  roasts: string[]; // array of 5 generated roasts
  selected_roast: string | null;
  credits_used: number;
  created_at: string;
}

// ─── Roast Card (shareable) ───────────────────────────────────────────────────
export interface RoastCard {
  roast_id: string;
  roast_text: string;
  personality_id: string;
  personality_name: string;
  personality_emoji: string;
  user_display_name: string;
  created_at: string;
}

// ─── Battles ─────────────────────────────────────────────────────────────────
export interface RoastBattle {
  id: string;
  challenger_id: string;
  opponent_id: string;
  challenger_roast_id: string | null;
  opponent_roast_id: string | null;
  status: BattleStatus;
  winner_id: string | null;
  challenger_votes: number;
  opponent_votes: number;
  // Migration 004 columns
  challenger_opening_roast: string | null;
  challenger_personality_id: string | null;
  opponent_opening_roast: string | null;
  opponent_personality_id: string | null;
  voting_opens_at: string | null;
  voting_closes_at: string | null;
  created_at: string;
  completed_at: string | null;
  // Joined fields (enriched in app layer)
  challenger_profile?: Profile;
  opponent_profile?: Profile;
  challenger_roast?: Roast;
  opponent_roast?: Roast;
}

export interface BattleInvite {
  id: string;
  battle_id: string;
  inviter_id: string;
  invitee_username: string;
  personality_id: string;
  opening_roast: string;
  created_at: string;
}

// ─── Usage Records ────────────────────────────────────────────────────────────
export interface UsageRecord {
  id: string;
  user_id: string;
  action_type: string;
  credits_used: number;
  ai_tokens_used: number | null;
  ai_cost_estimate: number | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

// ─── Admin ────────────────────────────────────────────────────────────────────
export interface AdminStats {
  total_users: number;
  active_subscriptions: number;
  total_roasts: number;
  revenue_estimate_zar: number;
}

export interface AdminUser {
  id: string;
  email: string;
  username: string;
  subscription_status: SubscriptionStatus;
  credits_remaining: number;
  roast_count: number;
  is_banned: boolean;
  created_at: string;
}

// ─── Reports ─────────────────────────────────────────────────────────────────
export interface Report {
  id: string;
  reporter_id: string;
  reported_user_id: string | null;
  roast_id: string | null;
  reason: string;
  status: ReportStatus;
  created_at: string;
}

// ─── Edge Function payloads ───────────────────────────────────────────────────
export interface RoastGenerateRequest {
  roast_type: RoastType;
  personality_id: string;
  intensity: number;
  input_text?: string;
  // image_base64 removed (S6 fix) — use image_path only
  image_path?: string;
}

export interface RoastGenerateResponse {
  roasts: string[];
  roast_id: string;
}
