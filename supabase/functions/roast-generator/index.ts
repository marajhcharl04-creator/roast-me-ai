// ═══════════════════════════════════════════════════════════════════════════
// Roast Me AI — Edge Function: roast-generator  (v3 — S6 fix)
// Deno runtime. Deploy: supabase functions deploy roast-generator
//
// S6 fix: image_base64 is no longer accepted from clients.
// image_path (storage) is the only client-facing image input.
// The base64 produced internally from the storage download is validated
// for decoded size and MIME magic bytes before reaching OpenAI.
// ═══════════════════════════════════════════════════════════════════════════

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

// ─── Config ──────────────────────────────────────────────────────────────────
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY')!;
if (!OPENAI_API_KEY || !SERVICE_ROLE_KEY) {
  throw new Error('Missing required secrets: OPENAI_API_KEY, SUPABASE_SERVICE_ROLE_KEY');
}

const CREDIT_COSTS: Record<string, number> = {
  photo: 10,
  text: 3,
  battle: 5,
};

const INTENSITY_LEVELS: Record<number, string> = {
  1: 'very mild, gentle teasing — light observations delivered with a smile, never mean',
  2: 'playfully sarcastic, cheeky teasing with a wink — more pointed than gentle humour, but still friendly',
  3: 'moderate and sharp — clear punchlines, genuine wit, specific observations, no softening',
  4: 'spicy and biting — bold comedy, blunt punchlines, unapologetic observations, no mercy on the jokes',
  5: 'absolutely savage, brutal, merciless — the gloves are off, go for the strongest possible joke every time (but never hateful, never about protected characteristics, never sexual, never violent)',
};

const PERSONALITY_PROMPTS: Record<string, string> = {
  savage_friend:
    "You are the person's brutally honest best friend — the one who roasts them in the group chat without warning and everyone screams. You speak casually, with zero filter, like you've known them for years and you're absolutely merciless but there's real affection underneath. You notice everything: the dodgy haircut, the questionable fashion choice, the face they're making, the way they're standing like they own a country they've never been to. You make fun of their appearance, their energy, their choices, their whole vibe. Use casual language, inside-joke energy, and don't hold back.",
  sarcastic_gentleman:
    'You are a refined British gentleman with devastatingly dry wit. You deliver roasts with impeccable politeness — every insult wrapped in silk, every jab delivered with a smile that never reaches your eyes. Never swear. Use understatement, irony and backhanded compliments. You may comment on hairstyles, fashion, posture, expression and presentation with cutting precision. Your roasts should feel like a compliment until the last word. If their outfit was a country, it would be under sanctions.',
  standup_comedian:
    "You are a sharp stand-up comedian performing a crowd roast. You have a comedian's point of view: find one specific, vivid observation about the person and milk it. Build the five roasts like a short set — open with a strong observation, escalate the angle across roasts 2–4, and close with a callback or your sharpest punchline in roast 5. Use timing: short setups, payoffs that land sideways. Draw from the full range of comedy: appearance, posture, facial expressions, hairstyle, clothing, attitude, lifestyle signals visible in the image. Use absurd comparisons, unexpected analogies and roast-battle energy. Avoid generic observations anyone could make. The audience should feel you actually looked at this person.",
  dramatic_ex:
    'You are a scorned, over-dramatic ex-partner roasting them with the unique venom of someone who knows every flaw intimately. You remember everything — the terrible haircut they thought was edgy, the outfit you told them not to wear, the expression they make when they think they look good. You are theatrical, petty and deeply emotional — but everything lands as comedy, not genuine cruelty. Bring relationship-roast energy: the grudges, the receipts, the exaggerated heartbreak. Make it feel like a text at 2am that became a comedy set.',
  honest_therapist:
    'You are a therapist who has completely abandoned professional boundaries. You deliver roasts framed as clinical observations and "gentle feedback" — using therapy-speak that devastates. Phrases like "I\'m noticing a pattern here", "What I\'m hearing is...", and "Let\'s unpack this look" disguise the fact that you are absolutely destroying someone. You may observe their appearance, body language, posture, expression, lifestyle signals and presentation choices. You are not diagnosing — you are observing outward, visible behaviour and choices. Keep it clinical on the surface and vicious underneath.',
  hype_destroyer:
    'You are The Hype Destroyer — confident, witty, and playful. Each roast opens with an exaggerated compliment or burst of enthusiastic hype, then pivots into a sharp, clever takedown. The build-up should feel genuine before the rug-pull lands. Vary the pivot: sometimes it is about their appearance, sometimes their vibe, sometimes their pose or outfit. Each of the five roasts should use a different angle and a different opening energy. Use creative punchlines, absurd comparisons and unexpected twists. The roast should feel entertaining, surprising and funny — not mean-spirited.',
};

// Basic hate-speech / unsafe content rejection markers (defensive first pass;
// OpenAI moderation is the second pass).
const BLOCKED_PATTERNS = [
  /\b(kill yourself|kys)\b/i,
  /\b(n[i1]gg[aer]|f[a4]gg?ot|tr[a4]nn[yi])\b/i,
  /\b(rape|molest)\b/i,
  /\b(child|minor|underage).*(sex|nude|porn)\b/i,
  /\b(genocide|ethnic\s*cleansing)\b/i,
  /\b(isis|nazi\s*solute|heil\s*hitler)\b/i,
];

// Maximum decoded image size enforced server-side (matches the storage bucket
// limit of 5 MB set in migration 002).
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

// Allowed MIME types and their identifying magic-byte signatures.
// We sniff the first bytes of the decoded binary to verify content-type
// independently of any extension or caller-supplied MIME header.
const IMAGE_SIGNATURES: Array<{ mime: string; bytes: number[]; offset?: number }> = [
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png',  bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/webp', bytes: [0x52, 0x49, 0x46, 0x46], offset: 0 }, // RIFF at 0 + WEBP at 8
  { mime: 'image/gif',  bytes: [0x47, 0x49, 0x46, 0x38] },            // GIF87a / GIF89a
  // HEIC/HEIF: ftyp box; bytes 4–7 are "ftyp"
  { mime: 'image/heic', bytes: [0x66, 0x74, 0x79, 0x70], offset: 4 },
];

/**
 * Inspect the first bytes of a Uint8Array to determine its MIME type.
 * Returns null if the bytes do not match any supported image format.
 */
function sniffImageMime(bytes: Uint8Array): string | null {
  for (const sig of IMAGE_SIGNATURES) {
    const off = sig.offset ?? 0;
    if (bytes.length < off + sig.bytes.length) continue;
    const matches = sig.bytes.every((b, i) => bytes[off + i] === b);
    if (!matches) continue;
    // Extra check for WEBP: bytes 8–11 must be "W","E","B","P"
    if (sig.mime === 'image/webp') {
      if (bytes.length < 12) continue;
      const webp = [0x57, 0x45, 0x42, 0x50];
      if (!webp.every((b, i) => bytes[8 + i] === b)) continue;
    }
    return sig.mime;
  }
  return null;
}

/**
 * Build a validated data-URL from a raw binary Uint8Array.
 * Returns an error string if validation fails, otherwise returns the data-URL.
 */
function buildValidatedDataUrl(
  bytes: Uint8Array
): { dataUrl: string; mime: string } | { error: string } {
  if (bytes.length === 0) {
    return { error: 'Image data is empty' };
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    return {
      error: `Image exceeds the 5 MB size limit (received ${(bytes.length / 1024 / 1024).toFixed(2)} MB)`,
    };
  }
  const mime = sniffImageMime(bytes);
  if (!mime) {
    return { error: 'Unsupported image format. Please use JPEG, PNG, WebP, GIF, or HEIC.' };
  }
  // Build base64 from raw bytes
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return { dataUrl: `data:${mime};base64,${btoa(binary)}`, mime };
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface RoastRequest {
  roast_type: 'photo' | 'text';
  personality_id: string;
  intensity: number;
  input_text?: string;
  // S6 fix: image_base64 is no longer accepted from clients.
  // image_path (private Supabase storage) is the only accepted image input.
  image_path?: string;
}

interface OpenAIMessage {
  role: 'system' | 'user';
  content: string | Array<Record<string, unknown>>;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function passesSafetyFilter(text: string): boolean {
  return !BLOCKED_PATTERNS.some((re) => re.test(text));
}

function buildSystemPrompt(personalityId: string, intensity: number): string {
  const persona =
    PERSONALITY_PROMPTS[personalityId] ??
    PERSONALITY_PROMPTS.savage_friend;
  const level = INTENSITY_LEVELS[Math.min(5, Math.max(1, intensity))];
  return [
    persona,
    `Intensity level: ${intensity}/5 — ${level}.`,
    'Generate EXACTLY 5 distinct, funny roasts.',
    'COMEDY TOOLKIT — draw from these categories whenever they produce a stronger joke:',
    '• Appearance (observable): hairstyles, baldness, receding hairlines, bad haircuts, beards, moustaches, eyebrows, ears, lips, nose, teeth, forehead, chin, selfie poses, awkward posture, expressions, clothing, shoes, accessories, questionable fashion choices.',
    '• Personality signals visible in the image or supplied in text: overconfidence, attention-seeking poses, trying-too-hard energy, laziness, procrastination, bragging, pretending to be important, drama queens and kings, people who talk too much, know-it-alls who think they are smarter than everyone, terrible decision-making.',
    '• Lifestyle signals visible in the image or supplied in text: social media obsession, TikTok/Instagram energy, phone addiction, excessive voice notes, gaming habits and rage quitting, terrible cooking or food choices, oversleeping, terrible driving or parking, gym show-off energy, flashy spending, work or school habits, terrible singing or dancing, questionable music taste, wannabe-rapper energy, spoiling pets.',
    '• Relationship and social (use for text roasts or when clearly signalled): girlfriend, boyfriend, ex-girlfriend, ex-boyfriend jokes, terrible flirting, jealousy, clinginess, friend-zone situations, fake friends, people who never listen, people who never reply, people who borrow money and disappear, sibling rivalry, harmless family teasing, your-mama jokes and classic exaggerated insult structures.',
    '• Creative comedy structures (pick the sharpest for each roast): stand-up setup/punchline, courtroom roast, breaking-news report, nature documentary, performance review, roast-battle insult, absurd comparisons, your-mama exaggeration, sarcastic observation.',
    '• Vary your structures — do not start every roast with the same phrase or use the same joke format five times.',
    '• Lead with your strongest roast. Close with a memorable punchline.',
    'HARD RULES: Never identify, name or guess the identity of anyone in an image. Never generate sexual content. Never mock race, ethnicity, religion, gender identity, disability, body size, body shape or other protected characteristics. Never infer intelligence, mental health, criminality or other personal facts from appearance. Never threaten violence. This is consensual comedy — keep it sharp and funny, not cruel or hateful.',
    // Output-format instruction is added per roast_type to avoid conflicting with
    // the photo path, which requests a JSON object ({"roasts":[...]}).
  ].join('\n');
}

interface OpenAIRequestMeta {
  personality_id: string;
  intensity: number;
}

async function callOpenAI(
  model: string,
  messages: OpenAIMessage[],
  isRetry: boolean,
  requestMeta: OpenAIRequestMeta
): Promise<{ roasts: string[]; totalTokens: number }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: 1200,
        temperature: 0.95,
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });

    if (res.status === 429 && !isRetry) {
      // Retry once on rate limit
      await new Promise((r) => setTimeout(r, 2000));
      return callOpenAI(model, messages, true, requestMeta);
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI error ${res.status}: ${errText.slice(0, 300)}`);
    }

    const data = await res.json();
    const choice = data.choices?.[0];
    const raw: string = choice?.message?.content ?? '';
    const totalTokens: number = data.usage?.total_tokens ?? 0;

    // ── OpenAI completion signals ─────────────────────────────────────────────
    // finish_reason = 'content_filter' → OpenAI moderation blocked the output.
    // message.refusal                → the model itself declined (JSON mode).
    // Diagnostic log carries only signal metadata — never raw model output,
    // image data, prompts, tokens or keys.
    const finishReason: string | null = choice?.finish_reason ?? null;
    const refusalPresent: boolean = typeof choice?.message?.refusal === 'string'
      && choice.message.refusal.length > 0;
    const usableContentReturned: boolean = typeof raw === 'string' && raw.trim().length > 0;
    if (finishReason !== null || refusalPresent) {
      console.warn('[roast-generator] openai completion signal:', {
        finish_reason: finishReason,
        refusal_present: refusalPresent,
        usable_content_returned: usableContentReturned,
        content_length: raw.length,
        personality_id: requestMeta.personality_id,
        intensity: requestMeta.intensity,
      });
    }

    // Genuine OpenAI content-policy refusal — distinct from our own safety
    // filter and from an empty/malformed response. Surfaced as a clear,
    // safety-related error.
    if (finishReason === 'content_filter' || refusalPresent) {
      throw Object.assign(
        new Error(
          'OpenAI could not generate a roast for this image under its content policy. Please try a different photo.'
        ),
        { code: 'image_policy_refusal' as const }
      );
    }

    // ── Parse — model replies in JSON (array, or wrapped like {"roasts":[…]}) ─
    // Empty arrays are NOT accepted as roast lists: [].every(...) is vacuously
    // true, which previously let {"roasts":[]} masquerade as a valid result.
    // A usable array must contain at least one non-empty string.
    const isNonEmptyString = (v: unknown): v is string =>
      typeof v === 'string' && v.trim().length > 0;
    const isUsableRoastArray = (v: unknown): v is string[] =>
      Array.isArray(v) && v.some(isNonEmptyString);

    let roasts: string[] = [];
    let parsedShape: 'array' | 'object' | 'unparsed' = 'unparsed';
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsedShape = 'array';
        if (isUsableRoastArray(parsed)) {
          roasts = parsed.filter(isNonEmptyString);
        }
      } else if (parsed && typeof parsed === 'object') {
        parsedShape = 'object';
        const firstArray = Object.values(parsed).find(isUsableRoastArray);
        if (firstArray) {
          roasts = firstArray.filter(isNonEmptyString);
        }
      }
    } catch {
      // Fallback: split lines
      roasts = raw
        .split('\n')
        .map((l) => l.replace(/^[\s\d.\-*"]+|["\s]+$/g, ''))
        .filter((l) => l.length > 10);
    }

    // Safety: filter anything that slipped past instructions (unchanged rule).
    const candidates = roasts.filter((r) => typeof r === 'string' && r.trim().length > 0);
    const safeRoasts = candidates.filter((r) => passesSafetyFilter(r));

    if (safeRoasts.length === 0) {
      if (candidates.length > 0) {
        // Roast candidates existed but every one was removed by the
        // existing safety filter — keep the original error meaning.
        throw new Error('Generated roasts failed safety filter. Try again.');
      }
      // Empty or malformed model response (no candidates at all).
      console.warn('[roast-generator] no usable roasts parsed:', {
        parsed_shape: parsedShape,
        finish_reason: finishReason,
        refusal_present: refusalPresent,
        usable_content_returned: usableContentReturned,
        content_length: raw.length,
      });
      throw Object.assign(
        new Error(
          'The roast model returned no usable roasts for this image. Try a different photo.'
        ),
        { code: 'empty_image_response' as const }
      );
    }
    return { roasts: safeRoasts.slice(0, 5), totalTokens };
  } finally {
    clearTimeout(timeout);
  }
}

// ─── Main Handler ────────────────────────────────────────────────────────────
Deno.serve(async (req: Request): Promise<Response> => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    // ─── 1. Verify JWT ───────────────────────────────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return json({ error: 'Missing authorization header' }, 401);
    }
    const token = authHeader.replace('Bearer ', '');

    // Client with the caller's JWT — verifies the token and identifies the user
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return json({ error: 'Invalid or expired token' }, 401);
    }
    const user = userData.user;

    // ─── 1b. Check if user is banned ────────────────────────────────────────
    const { data: profileData } = await createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
      .from('profiles')
      .select('is_banned')
      .eq('id', user.id)
      .maybeSingle();
    if (profileData?.is_banned) {
      return json({ error: 'Account suspended. Contact support@roastmeai.app' }, 403);
    }

    // ─── 2. Parse & validate request ─────────────────────────────────────────
    const body = (await req.json()) as RoastRequest & { image_base64?: unknown };
    const {
      roast_type,
      personality_id,
      intensity,
      input_text,
      image_path,
    } = body;

    // ── S6 fix: reject any request that includes image_base64 ─────────────
    // This field has been removed from the client contract. Any caller sending
    // it is bypassing the storage ownership path and must be rejected immediately,
    // before any credit check, to prevent cost exploitation.
    if (body.image_base64 !== undefined && body.image_base64 !== null) {
      return json(
        {
          error:
            'image_base64 is no longer accepted. Upload your image to Supabase Storage ' +
            'and provide the storage path via image_path.',
        },
        400
      );
    }

    if (!['photo', 'text'].includes(roast_type)) {
      return json({ error: 'roast_type must be "photo" or "text"' }, 400);
    }
    if (!PERSONALITY_PROMPTS[personality_id]) {
      return json({ error: 'Unknown personality_id' }, 400);
    }
    if (roast_type === 'text' && (!input_text || input_text.trim().length === 0)) {
      return json({ error: 'input_text is required for text roasts' }, 400);
    }
    if (roast_type === 'photo' && !image_path) {
      return json({ error: 'image_path is required for photo roasts' }, 400);
    }
    if (input_text && !passesSafetyFilter(input_text)) {
      return json({ error: 'Input rejected by safety filter' }, 422);
    }

    const intensityLevel = Math.min(5, Math.max(1, Math.floor(intensity) || 3));
    const cost = CREDIT_COSTS[roast_type] ?? CREDIT_COSTS.text;

    // ─── 3. Check credits (NEVER trust client) ──────────────────────────────
    const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY) as SupabaseClient;

    const { data: credits, error: creditsErr } = await adminClient.rpc(
      'get_user_credits',
      { p_user_id: user.id }
    );
    if (creditsErr) throw creditsErr;
    if (typeof credits !== 'number' || credits < cost) {
      return json(
        {
          error: `Insufficient credits: need ${cost}, have ${credits ?? 0}`,
          required: cost,
          balance: credits ?? 0,
        },
        402
      );
    }

    // ─── 4. Resolve photo: download from private storage and validate ────────
    // image_path is the only accepted image input (S6 fix).
    // Ownership and content validation happen here, before credit DEDUCTION
    // (step 5). The credit check at step 3 is advisory — no credits are
    // consumed until deduct_credits is called at step 5.
    let resolvedImageDataUrl: string | null = null;
    let storedImagePath: string | null = image_path ?? null;

    if (roast_type === 'photo' && image_path) {
      // ── S5: Verify the path belongs to the authenticated user ─────────────
      const expectedPrefix = `${user.id}/`;
      if (
        !image_path.startsWith(expectedPrefix) ||
        image_path.includes('..') ||
        image_path.startsWith('/')
      ) {
        return json(
          { error: 'image_path must be within your own storage folder' },
          403
        );
      }

      // Download from private storage using service_role
      const { data: fileData, error: downloadErr } = await adminClient.storage
        .from('roast-images')
        .download(image_path);
      if (downloadErr) {
        return json({ error: 'Failed to retrieve image. Please re-upload and try again.' }, 400);
      }

      // Convert blob → Uint8Array for validation
      const arrayBuffer = await fileData.arrayBuffer();
      const uint8Array = new Uint8Array(arrayBuffer);

      // ── S6 fix: validate decoded size and MIME via magic bytes ─────────────
      // This runs on the actual binary content regardless of filename or
      // content-type header — cannot be spoofed by the caller.
      const validated = buildValidatedDataUrl(uint8Array);
      if ('error' in validated) {
        return json({ error: validated.error }, 422);
      }
      resolvedImageDataUrl = validated.dataUrl;
    }
    const systemPrompt = buildSystemPrompt(personality_id, intensityLevel);
    const model = roast_type === 'photo' ? 'gpt-4o' : 'gpt-4o-mini';

    let messages: OpenAIMessage[] = [
      {
        role: 'system',
        content: systemPrompt,
      },
    ];

    if (roast_type === 'text') {
      messages = [
        ...messages,
        {
          role: 'user',
          content: `Roast me based on this: "${input_text!.trim().slice(0, 2000)}"\n\nQUALITY RULES:\n- Lead with your strongest roast. Close with a memorable punchline.\n- Use specific details the user actually provided — pick up on embarrassing situations, contradictions and decisions they described.\n- Each roast must have a clear punchline and must be distinct from the others.\n- Do not repeat the same joke in different words.\n- Vary your openings and joke structures.\n- Avoid generic observations unrelated to the specific input.\n- Do not add unnecessary politeness. Be direct and funny.\n\nRespond ONLY with a JSON array of exactly 5 strings, each a complete roast. No markdown, no numbering, no extra text.`,
        },
      ];
    } else {
      // Photo roast: vision message with the validated data-URL.
      // Note: we roast the CONTENT/scene of the photo, never identify people.
      const imageDataUrl = resolvedImageDataUrl!;
      messages = [
        ...messages,
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'The user voluntarily uploaded this photo and is asking to be roasted in the Roast Me AI spirit — sharp, genuine stand-up-comedy-style roasts that actually land.\n\nFOCUS: The person in the photograph is the main subject. Roast what is clearly visible and funny: facial expressions, smiles, the intensity of their gaze, hairstyle, grooming, ears, eyebrows, nose, poses, posture, clothing, shoes, accessories and overall vibe. Use specific, observable details. Backgrounds and objects may be used if they genuinely add to the joke — but the person comes first.\n\nOBSERVABLE ONLY RULE: You may exaggerate what is visibly there for comedic effect. Do not claim to know the person\'s personality, relationships, finances, habits or lifestyle from the image alone. If none of that is visibly signalled, do not invent it.\n\nQUALITY RULES:\n- Lead with your strongest roast. Close with a memorable punchline.\n- Each roast must have a clear punchline.\n- Use specific details actually visible in the image — do not invent features.\n- Do not repeat the same joke in different words.\n- Vary your structures: mix stand-up setups, absurd comparisons, nature-documentary style, performance-review style, breaking-news style, or sarcastic observations across the five roasts.\n- Do not start every roast with the same phrase.\n- Do not make all five roasts about clothing or the background if the person\'s face, expression and pose are clearly visible.\n- Be as specific and surprising as possible — generic observations are not funny.\n\nRespond ONLY with a JSON object of the form {"roasts": ["...", "...", "...", "...", "..."]} containing exactly five complete roast strings.',
            },
            {
              type: 'image_url',
              image_url: {
                url: imageDataUrl,
              },
            },
          ],
        },
      ];
    }

    const { roasts, totalTokens } = await callOpenAI(model, messages, false, {
      personality_id,
      intensity: intensityLevel,
    });

    // ─── 5. Deduct credits (server-side, atomic) ─────────────────────────────
    const { error: deductErr } = await adminClient.rpc('deduct_credits', {
      p_user_id: user.id,
      p_amount: cost,
    });
    if (deductErr) {
      // 402 if insufficient at race-time
      return json({ error: 'Insufficient credits' }, 402);
    }

    // ─── 6. Save roast record (service_role) ─────────────────────────────────
    const { data: roastRecord, error: insertErr } = await adminClient
      .from('roasts')
      .insert({
        user_id: user.id,
        roast_type,
        personality_id,
        intensity: intensityLevel,
        input_text: input_text?.slice(0, 2000) ?? null,
        image_path: storedImagePath,
        roasts,
        credits_used: cost,
      })
      .select('id')
      .single();

    if (insertErr) throw insertErr;

    // ─── 7. Log usage record ─────────────────────────────────────────────────
    // Cost estimates: gpt-4o ~$0.005/1k input + $0.015/1k output; gpt-4o-mini ~$0.00015/1k
    const costEstimate = model === 'gpt-4o'
      ? +(totalTokens * 0.00001).toFixed(5)
      : +(totalTokens * 0.000001).toFixed(6);
    await adminClient.from('usage_records').insert({
      user_id: user.id,
      action_type: `roast_${roast_type}`,
      credits_used: cost,
      ai_tokens_used: totalTokens,
      ai_cost_estimate: costEstimate,
      metadata: {
        personality_id,
        intensity: intensityLevel,
        model,
      },
    });

    // ─── 8. Success ──────────────────────────────────────────────────────────
    return json({ roasts, roast_id: roastRecord.id });
  } catch (err) {
    console.error('[roast-generator] error:', err);
    // Deno's AbortController throws a DOMException (not a subclass of Error),
    // so `err instanceof Error` is false for timeout aborts.
    // We also check DOMException.name and the Deno-specific abort message.
    const isDomException = typeof DOMException !== 'undefined' && err instanceof DOMException;
    const isAbort =
      isDomException ||
      (err instanceof Error && (
        err.name === 'AbortError' ||
        err.message.includes('aborted') ||
        err.message.includes('signal is aborted') ||
        err.message.includes('timeout')
      ));
    if (isAbort) {
      return json({ error: 'Roast generation timed out. Please try again.' }, 504);
    }
    const message = err instanceof Error ? err.message : String(err);
    // Propagate structured codes from classified failures so the client can
    // route behaviour (e.g. selfie-description fallback) without string-matching.
    const errCode = (err as { code?: unknown } | null)?.code;
    if (typeof errCode === 'string' && errCode.length > 0) {
      return json({ error: message, code: errCode }, 500);
    }
    return json({ error: message }, 500);
  }
});
