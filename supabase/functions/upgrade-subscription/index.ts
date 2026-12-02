// ═══════════════════════════════════════════════════════════════════════════
// Roast Me AI — Edge Function: upgrade-subscription
// Flips a user's subscription to Pro (or back to free) with 100 monthly
// credits. Clients cannot write to subscriptions directly (RLS blocks it);
// this is the single server-side write path for test-mode upgrades and
// payment-provider webhooks (Google Play / Stripe / Yoco).
//
// Deploy: supabase functions deploy upgrade-subscription
// Auth:   caller's Supabase JWT. Webhook callers may instead present a
//         shared secret via the X-Webhook-Secret header (set WEBHOOK_SECRET).
// ═══════════════════════════════════════════════════════════════════════════

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const WEBHOOK_SECRET = Deno.env.get('WEBHOOK_SECRET') ?? '';

const PRO_MONTHLY_CREDITS = 100;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

interface UpgradeRequest {
  action: 'upgrade' | 'downgrade' | 'sync';
  plan?: string;
  google_play_token?: string;
  stripe_customer_id?: string;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    // ─── Identify the caller: JWT (app) or webhook secret ───────────────────
    let userId: string;
    let plan = 'pro_monthly';
    let googleToken: string | null = null;
    let stripeId: string | null = null;
    let action: UpgradeRequest['action'] = 'upgrade';

    const webhookSecret = req.headers.get('X-Webhook-Secret');
    const authHeader = req.headers.get('Authorization');

    if (webhookSecret && WEBHOOK_SECRET && webhookSecret === WEBHOOK_SECRET) {
      // Webhook path — user id must be in the body
      const body = (await req.json()) as UpgradeRequest & { user_id: string };
      if (!body.user_id) return json({ error: 'user_id required for webhook calls' }, 400);
      userId = body.user_id;
      action = body.action ?? 'sync';
      plan = body.plan ?? plan;
      googleToken = body.google_play_token ?? null;
      stripeId = body.stripe_customer_id ?? null;
    } else if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.replace('Bearer ', '');
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
      const { data: userData, error: userErr } = await userClient.auth.getUser();
      if (userErr || !userData?.user) {
        return json({ error: 'Invalid or expired token' }, 401);
      }
      userId = userData.user.id;

      const body = (await req.json().catch(() => ({}))) as UpgradeRequest;
      action = body.action ?? 'upgrade';
      plan = body.plan ?? plan;
      googleToken = body.google_play_token ?? null;
      stripeId = body.stripe_customer_id ?? null;
    } else {
      return json({ error: 'Missing authorization' }, 401);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // ─── Apply the change ──────────────────────────────────────────────────
    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1);

    const payload = {
      status: action === 'downgrade' ? 'free' : 'pro',
      plan: action === 'downgrade' ? 'free' : plan,
      credits_remaining: action === 'downgrade' ? 5 : PRO_MONTHLY_CREDITS,
      credits_reset_at: nextMonth.toISOString(),
      updated_at: new Date().toISOString(),
      ...(googleToken && { google_play_token: googleToken }),
      ...(stripeId && { stripe_customer_id: stripeId }),
    };

    const { data: existing } = await admin
      .from('subscriptions')
      .select('id, credits_remaining, status')
      .eq('user_id', userId)
      .maybeSingle();

    let result;
    if (existing) {
      // Never stack credits on an already-active Pro subscription
      const credits =
        action === 'downgrade' || existing.status !== 'pro'
          ? payload.credits_remaining
          : existing.credits_remaining;
      const { data, error } = await admin
        .from('subscriptions')
        .update({ ...payload, credits_remaining: credits })
        .eq('user_id', userId)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } else {
      const { data, error } = await admin
        .from('subscriptions')
        .insert({ user_id: userId, ...payload })
        .select()
        .single();
      if (error) throw error;
      result = data;
    }

    // Log it
    await admin.from('usage_records').insert({
      user_id: userId,
      action_type: `subscription_${action}`,
      credits_used: 0,
      metadata: { plan: payload.plan, source: webhookSecret ? 'webhook' : 'app' },
    });

    return json({
      status: result.status,
      plan: result.plan,
      credits_remaining: result.credits_remaining,
      credits_reset_at: result.credits_reset_at,
    });
  } catch (err) {
    console.error('[upgrade-subscription] error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return json({ error: message }, 500);
  }
});
