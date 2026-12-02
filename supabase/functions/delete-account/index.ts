// ═══════════════════════════════════════════════════════════════════════════
// Roast Me AI — Edge Function: delete-account
// Deletes all user data and the auth.users record using service_role.
// The client cannot delete auth.users; that requires the admin API.
//
// Deploy: supabase functions deploy delete-account
// ═══════════════════════════════════════════════════════════════════════════

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    // ─── 1. Authenticate the caller ──────────────────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return json({ error: 'Missing authorization header' }, 401);
    }
    const token = authHeader.replace('Bearer ', '');

    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return json({ error: 'Invalid or expired token' }, 401);
    }
    const userId = userData.user.id;

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // ─── 2. Delete storage objects ───────────────────────────────────────────
    // List objects in the user's private folder
    const { data: storageObjects } = await admin.storage
      .from('roast-images')
      .list(userId, { limit: 1000 });

    if (storageObjects && storageObjects.length > 0) {
      const paths = storageObjects.map((o) => `${userId}/${o.name}`);
      await admin.storage.from('roast-images').remove(paths);
    }

    // ─── 3. Delete application data ──────────────────────────────────────────
    // Order matters: foreign-key constraints cascade most things, but
    // explicitly deleting in dependency order is safer.
    await admin.from('battle_votes').delete().eq('voter_id', userId);
    await admin.from('usage_records').delete().eq('user_id', userId);
    await admin.from('roasts').delete().eq('user_id', userId);
    await admin.from('reports').delete().eq('reporter_id', userId);
    // roast_battles: cascade handles rows where user is challenger or opponent
    // subscriptions, profiles: cascade from auth.users deletion

    // ─── 4. Delete the auth.users record (admin API, service_role only) ──────
    const { error: deleteErr } = await admin.auth.admin.deleteUser(userId);
    if (deleteErr) throw deleteErr;

    return json({ deleted: true });
  } catch (err) {
    console.error('[delete-account] error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return json({ error: message }, 500);
  }
});
