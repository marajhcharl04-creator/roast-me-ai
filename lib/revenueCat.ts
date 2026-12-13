/**
 * lib/revenueCat.ts — RevenueCat initialisation and purchase helpers
 *
 * Architecture:
 *   • configure() is called once at app start (native platforms only).
 *   • logInUser() is called after Supabase sign-in; uses the Supabase UUID as
 *     the RevenueCat App User ID so the webhook can match purchases to users.
 *   • logOutUser() is called on sign-out.
 *   • getOfferings() / purchasePackage() / restorePurchases() are called by
 *     the paywall.
 *
 * Security:
 *   • The Android public SDK key is EXPO_PUBLIC_RC_ANDROID_KEY (safe in bundle).
 *   • The RevenueCat webhook secret stays server-side in Supabase secrets.
 *   • Pro status is NEVER granted based solely on a client-side RC check;
 *     the Supabase webhook (upgrade-subscription Edge Function) is the only
 *     path that writes isPro = true to the database.
 *
 * Platform:
 *   • iOS and web return early with an UnsupportedPlatformError message
 *     rather than crashing. This phase targets Android only.
 */

import { Platform } from 'react-native';
import Purchases, {
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  type PurchasesOfferings,
  type PurchasesPackage,
  type CustomerInfo,
} from 'react-native-purchases';

// Product and entitlement identifiers — must match RevenueCat dashboard exactly.
export const RC_ENTITLEMENT_ID = 'roast_me_ai_pro';
export const RC_GOOGLE_PRODUCT_ID = 'roast_me_ai_pro_monthly';

// ─── Initialise ───────────────────────────────────────────────────────────────
let _configured = false;

export function configureRevenueCat(): void {
  if (Platform.OS !== 'android') return; // Android only in this phase
  if (_configured) return;               // Idempotent — safe to call in hot-reload

  const apiKey = process.env.EXPO_PUBLIC_RC_ANDROID_KEY;
  if (!apiKey) {
    console.warn(
      '[RevenueCat] EXPO_PUBLIC_RC_ANDROID_KEY is not set. ' +
      'Subscription purchases will not work. ' +
      'Set this variable in your .env.local and EAS environment.'
    );
    return;
  }

  try {
    Purchases.setLogLevel(
      __DEV__ ? LOG_LEVEL.DEBUG : LOG_LEVEL.ERROR
    );
    Purchases.configure({ apiKey });
    _configured = true;
    console.log('[RevenueCat] configured for Android ✅');
  } catch (e) {
    console.error('[RevenueCat] configure() threw:', e instanceof Error ? e.message : e);
  }
}

// ─── Identity ─────────────────────────────────────────────────────────────────
let _currentRcUserId: string | null = null;

/**
 * Call after Supabase sign-in. Uses the Supabase UUID as the RC App User ID
 * so that webhook events can be matched to the correct Supabase user.
 */
export async function logInUser(supabaseUserId: string): Promise<void> {
  if (Platform.OS !== 'android' || !_configured) return;
  if (_currentRcUserId === supabaseUserId) return; // Already logged in as same user
  try {
    await Purchases.logIn(supabaseUserId);
    _currentRcUserId = supabaseUserId;
    console.log('[RevenueCat] logged in user', supabaseUserId.slice(0, 8) + '…');
  } catch (e) {
    console.warn('[RevenueCat] logIn failed:', e);
  }
}

/**
 * Call on sign-out to dissociate the RC session from the Supabase user.
 * Clears the anonymous flag; the next SDK call will generate a new anonymous ID.
 */
export async function logOutUser(): Promise<void> {
  if (Platform.OS !== 'android' || !_configured) return;
  if (!_currentRcUserId) return;
  try {
    await Purchases.logOut();
    _currentRcUserId = null;
    console.log('[RevenueCat] logged out');
  } catch (e) {
    // logOut fails if the user is already anonymous — safe to ignore
    console.warn('[RevenueCat] logOut failed (may already be anonymous):', e);
  }
}

// ─── Offerings ────────────────────────────────────────────────────────────────
export async function getOfferings(): Promise<PurchasesOfferings | null> {
  if (Platform.OS !== 'android') return null;
  if (!_configured) {
    console.warn('[RevenueCat] getOfferings called before configure — SDK not initialized');
    return null;
  }
  try {
    console.log('[RevenueCat] fetching offerings…');
    const offerings = await Purchases.getOfferings();
    // Diagnostic log — no keys or personal data
    const current = offerings.current;
    console.log('[RevenueCat] offerings received. current offering:', current?.identifier ?? 'null');
    if (current) {
      const pkgIds = current.availablePackages.map(p => p.identifier);
      const productIds = current.availablePackages.map(p => p.product.identifier);
      console.log('[RevenueCat] available packages:', pkgIds);
      console.log('[RevenueCat] product identifiers:', productIds);
    } else {
      console.warn('[RevenueCat] no current offering — ensure a "default" offering is active in the RC dashboard');
    }
    return offerings;
  } catch (e) {
    const rcErr = e as { code?: string; message?: string };
    console.error('[RevenueCat] getOfferings error — code:', rcErr?.code, 'message:', rcErr?.message);
    return null;
  }
}

// ─── Purchase ─────────────────────────────────────────────────────────────────
export type PurchaseResult =
  | { ok: true; customerInfo: CustomerInfo }
  | { ok: false; cancelled: boolean; code: string; message: string };

export async function purchasePackage(
  pkg: PurchasesPackage
): Promise<PurchaseResult> {
  if (Platform.OS !== 'android' || !_configured) {
    return {
      ok: false,
      cancelled: false,
      code: 'UNSUPPORTED',
      message: 'Purchases are not available on this platform.',
    };
  }

  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    return { ok: true, customerInfo };
  } catch (err: unknown) {
    const e = err as { code?: string; message?: string; userCancelled?: boolean };
    const cancelled =
      e?.userCancelled === true ||
      e?.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR;
    return {
      ok: false,
      cancelled,
      code: e?.code ?? 'UNKNOWN',
      message: e?.message ?? 'Purchase failed.',
    };
  }
}

// ─── Restore ──────────────────────────────────────────────────────────────────
export type RestoreResult =
  | { ok: true; hasPro: boolean; customerInfo: CustomerInfo }
  | { ok: false; message: string };

export async function restorePurchases(): Promise<RestoreResult> {
  if (Platform.OS !== 'android' || !_configured) {
    return {
      ok: false,
      message: 'Purchase restore is not available on this platform.',
    };
  }

  try {
    const customerInfo = await Purchases.restorePurchases();
    const hasPro =
      typeof customerInfo.entitlements.active[RC_ENTITLEMENT_ID] !== 'undefined';
    return { ok: true, hasPro, customerInfo };
  } catch (err: unknown) {
    const e = err as { message?: string };
    return {
      ok: false,
      message: e?.message ?? 'Restore failed. Please try again.',
    };
  }
}

// ─── Customer info (silent check) ────────────────────────────────────────────
export async function getCustomerInfo(): Promise<CustomerInfo | null> {
  if (Platform.OS !== 'android' || !_configured) return null;
  try {
    return await Purchases.getCustomerInfo();
  } catch {
    return null;
  }
}
