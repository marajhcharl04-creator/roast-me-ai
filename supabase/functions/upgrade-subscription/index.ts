// ═══════════════════════════════════════════════════════════════════════════
// Roast Me AI — Edge Function: upgrade-subscription  (v2 — secure)
//
// Auth paths:
//   A. Payment webhook  — X-Webhook-Secret header = WEBHOOK_SECRET env var
//      - Grants real Pro (upgrade_source = 'payment_webhook')
//      - Used by Google Play RTDN, Stripe/Yoco webhooks
//
//   B. App JWT (dev/test only) — requires ALLOW_TEST_UPGRADES = "true" env var
//      - Grants dev_test Pro (upgrade_source = 'dev_test')
//      - MUST be disabled (env var absent/false) in production
//      - Only supports 'upgrade' and 'downgrade' actions
//
// S1 fix: a bare JWT call can NEVER grant payment-verified Pro.
// Deploy: supabase functions deploy upgrade-subscription
// ═══════════════════════════════════════════════════════════════════════════

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL       = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY   = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY           = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const WEBHOOK_SECRET     = Deno.env.get('WEBHOOK_SECRET') ?? '';
// Set to "true" only in development/staging environments.
// In production this must be absent or "false".
const ALLOW_TEST_UPGRADES = Deno.env.get('ALLOW_TEST_UPGRADES') === 'true';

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

// Constant-time string comparison (S9: prevent timing attacks on the secret).
async function safeCompare(a: string, b: string): Promise<boolean> {
  if (a.length !== b.length) return false;
  const enc = new TextEncoder();
  const ka = await crypto.subtle.importKey('raw', enc.encode(a), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const kb = await crypto.subtle.importKey('raw', enc.encode(b), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const msg = enc.encode('roast-me-ai-compare');
  const [sa, sb] = await Promise.all([
    crypto.subtle.sign('HMAC', ka, msg),
    crypto.subtle.sign('HMAC', kb, msg),
  ]);
  const va = new Uint8Array(sa);
  const vb = new Uint8Array(sb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

type UpgradeAction = 'upgrade' | 'downgrade' | 'sync';
type UpgradeSource = 'payment_webhook' | 'dev_test' | 'admin_grant';

interface WebhookBody {
  user_id: string;
  action?: UpgradeAction;
  plan?: string;
  google_play_token?: string;
  stripe_customer_id?: string;
  upgrade_source?: UpgradeSource;
}

interface AppBody {
  action?: UpgradeAction;
  plan?: string;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const webhookSecretHeader = req.headers.get('X-Webhook-Secret');
    const authHeader          = req.headers.get('Authorization');

    let userId: string;
    let action: UpgradeAction;
    let plan = 'free';
    let upgradeSource: UpgradeSource | 'free' = 'free';
    let googleToken: string | null = null;
    let stripeId: string | null = null;

    // ── Path A: Payment webhook ───────────────────────────────────────────
    if (webhookSecretHeader) {
      // Reject immediately if no secret is configured (misconfiguration guard)
      if (!WEBHOOK_SECRET) {
        console.error('[upgrade-subscription] WEBHOOK_SECRET is not set');
        return json({ error: 'Webhook not configured' }, 503);
      }

      const secretMatch = await safeCompare(webhookSecretHeader, WEBHOOK_SECRET);
      if (!secretMatch) {
        return json({ error: 'Invalid webhook secret' }, 401);
      }

      const body = (await req.json()) as WebhookBody;
      if (!body.user_id) return json({ error: 'user_id required for webhook calls' }, 400);

      userId        = body.user_id;
      action        = body.action ?? 'sync';
      plan          = body.plan ?? 'pro_monthly';
      upgradeSource = body.upgrade_source ?? 'payment_webhook';
      googleToken   = body.google_play_token ?? null;
      stripeId      = body.stripe_customer_id ?? null;

    // ── Path B: App JWT (dev/test only) ───────────────────────────────────
    } else if (authHeader?.startsWith('Bearer ')) {
      // S1: Block this path in production
      if (!ALLOW_TEST_UPGRADES) {
        return json(
          {
            error:
              'Direct subscription changes are not available. ' +
              'Please use the in-app purchase flow.',
          },
          403
        );
      }

      const token = authHeader.replace('Bearer ', '');
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
      const { data: userData, error: userErr } = await userClient.auth.getUser();
      if (userErr || !userData?.user) {
        return json({ error: 'Invalid or expired token' }, 401);
      }

      userId        = userData.user.id;
      const body    = (await req.json().catch(() => ({}))) as AppBody;
      action        = body.action ?? 'upgrade';
      plan          = action === 'downgrade' ? 'free' : 'dev_test_pro';
      upgradeSource = action === 'downgrade' ? 'free' : 'dev_test';

    } else {
      return json({ error: 'Missing authorization' }, 401);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // ── Apply the change ──────────────────────────────────────────────────
    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1);

    const isDowngrade = action === 'downgrade';
    const payload = {
      status:            isDowngrade ? 'free'  : 'pro',
      plan:              isDowngrade ? 'free'  : plan,
      upgrade_source:    isDowngrade ? 'free'  : upgradeSource,
      credits_remaining: isDowngrade ? 5       : PRO_MONTHLY_CREDITS,
      credits_reset_at:  nextMonth.toISOString(),
      updated_at:        new Date().toISOString(),
      ...(googleToken && { google_play_token: googleToken }),
      ...(stripeId   && { stripe_customer_id: stripeId   }),
    };

    const { data: existing } = await admin
      .from('subscriptions')
      .select('id, credits_remaining, status, upgrade_source')
      .eq('user_id', userId)
      .maybeSingle();

    let result;
    if (existing) {
      // Never stack credits on an already-active Pro subscription
      const keepExistingCredits =
        !isDowngrade &&
        existing.status === 'pro' &&
        existing.upgrade_source === 'payment_webhook' &&
        upgradeSource === 'payment_webhook';

      const credits = keepExistingCredits
        ? existing.credits_remaining
        : payload.credits_remaining;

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
      user_id:      userId,
      action_type:  `subscription_${action}`,
      credits_used: 0,
      metadata: {
        plan:           payload.plan,
        upgrade_source: payload.upgrade_source,
        source_path:    webhookSecretHeader ? 'webhook' : 'app_jwt',
      },
    });

    return json({
      status:           result.status,
      plan:             result.plan,
      upgrade_source:   result.upgrade_source,
      credits_remaining: result.credits_remaining,
      credits_reset_at: result.credits_reset_at,
    });

  } catch (err) {
    console.error('[upgrade-subscription] error:', err);
    // S12: return a generic message, not the raw error
    const isKnown = err instanceof Error &&
      (err.message.includes('not found') || err.message.includes('Invalid'));
    return json({ error: isKnown ? err.message : 'Internal server error' }, 500);
  }
});
