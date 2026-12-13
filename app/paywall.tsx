import { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription, useSubscriptionStore } from '@/hooks/useSubscription';
import { PRO_MONTHLY_CREDITS, PRO_PRICE_USD } from '@/lib/constants';
import {
  getOfferings,
  purchasePackage,
  restorePurchases,
  RC_ENTITLEMENT_ID,
} from '@/lib/revenueCat';
import type { PurchasesPackage } from 'react-native-purchases';

const PRO_FEATURES = [
  { emoji: '🔥', title: `${PRO_MONTHLY_CREDITS} credits per month`, desc: 'Photo roasts, text roasts, and battles' },
  { emoji: '🎭', title: 'All 6 personalities', desc: 'Hype Destroyer, Dramatic Ex, and more' },
  { emoji: '🎴', title: 'Premium roast cards', desc: 'Download & share with style' },
  { emoji: '⚔️', title: 'Roast Battles', desc: 'Challenge friends, let the community vote' },
  { emoji: '📊', title: 'Full history', desc: 'Keep all your roasts forever' },
  { emoji: '🏆', title: 'Battle badges', desc: 'Show off your win record' },
];

// Fallback display price — used only when RevenueCat has not yet returned a
// localised price. The actual charged amount always comes from Google Play.
const FALLBACK_PRICE = `$${PRO_PRICE_USD.toFixed(2)}`;

export default function PaywallScreen() {
  const { user } = useAuth();
  const { isPro, checkStatus } = useSubscription();
  const router = useRouter();

  const [proPackage, setProPackage] = useState<PurchasesPackage | null>(null);
  const [offeringsLoading, setOfferingsLoading] = useState(false);
  const [offeringsError, setOfferingsError] = useState<string | null>(null);
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);

  // ─── Load offerings ───────────────────────────────────────────────────────
  useEffect(() => {
    if (Platform.OS !== 'android') return; // No-op on web
    loadOfferings();
  }, []);

  const loadOfferings = async () => {
    setOfferingsLoading(true);
    setOfferingsError(null);
    try {
      const offerings = await getOfferings();
      if (!offerings) {
        setOfferingsError('Could not load subscription options. Check your connection.');
        return;
      }
      const current = offerings.current;
      if (!current) {
        setOfferingsError(
          'No subscription offering is configured. Configure a "default" offering in the RevenueCat dashboard.'
        );
        return;
      }
      // Find the monthly package (MONTHLY type, or first available)
      const pkg =
        current.monthly ??
        current.availablePackages.find((p) =>
          p.product.identifier.includes('monthly')
        ) ??
        current.availablePackages[0] ??
        null;

      if (!pkg) {
        setOfferingsError('No subscription packages found in the current offering.');
        return;
      }
      setProPackage(pkg);
    } catch (e) {
      const rcErr = e as { code?: string; message?: string };
      const detail = rcErr?.code ? ` (code: ${rcErr.code})` : '';
      setOfferingsError(`Failed to load subscription options${detail}. Please try again.`);
    } finally {
      setOfferingsLoading(false);
    }
  };

  // ─── Dev test (dev builds only, blocked in production by ALLOW_TEST_UPGRADES) ──
  const activateDevTest = async () => {
    if (!user) return;
    // Calling through useSubscriptionStore.getState().upgradeToPro calls the
    // Edge Function JWT path, which is blocked (HTTP 403) in production.
    const { upgradeToPro } = useSubscriptionStore.getState();
    const { error } = await upgradeToPro(user.id, 'dev_test_pro');
    if (error) {
      Alert.alert(
        'Dev Test Not Available',
        error.includes('Live payments') || error.includes('403')
          ? 'Live payment integration is active. Use the real Subscribe button.'
          : error
      );
    } else {
      Alert.alert(
        '🎉 Dev Test Pro Activated',
        'Development-only subscription (upgrade_source = dev_test). Blocked in production.',
        [{ text: "Let's Go!", onPress: () => router.back() }]
      );
    }
  };

  // ─── Subscribe ────────────────────────────────────────────────────────────
  const handleSubscribe = async () => {
    if (!user) {
      router.push('/(auth)/login');
      return;
    }

    if (Platform.OS !== 'android') {
      // Web: no RevenueCat Billing configured in this phase
      Alert.alert(
        '💳 Web Subscriptions',
        'Web subscription checkout is not yet available.\n\nUse the Android app to subscribe.',
        [{ text: 'OK' }]
      );
      return;
    }

    if (!proPackage) {
      // No package loaded — offer dev test fallback in development
      if (__DEV__) {
        Alert.alert(
          'No offering configured',
          'RevenueCat offering not loaded. Use Dev Test in development.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Dev Test', onPress: activateDevTest },
          ]
        );
      } else {
        Alert.alert(
          'Subscription unavailable',
          'Subscription options could not be loaded. Please try again later.'
        );
      }
      return;
    }

    setPurchasing(true);
    try {
      const result = await purchasePackage(proPackage);

      if (!result.ok) {
        if (result.cancelled) {
          // User tapped back — silent, no alert needed
          return;
        }
        if (result.code === 'PAYMENT_PENDING_ERROR') {
          Alert.alert(
            '⏳ Payment Pending',
            'Your purchase is pending approval. You will receive access once it is confirmed by Google Play.'
          );
          return;
        }
        Alert.alert(
          'Purchase Failed',
          result.message ?? 'Something went wrong. Please try again.'
        );
        return;
      }

      // ── Purchase succeeded on the client ──────────────────────────────────
      // IMPORTANT: We do NOT grant Pro here based on client-side result.
      // RevenueCat will fire a webhook → upgrade-subscription Edge Function
      // → Supabase sets status = 'pro'. We just refresh the subscription state
      // so the UI reflects what Supabase says.
      //
      // There may be a brief delay while the webhook processes. We inform the user.
      const hasPro =
        typeof result.customerInfo.entitlements.active[RC_ENTITLEMENT_ID] !== 'undefined';

      if (hasPro) {
        // Refresh Supabase subscription record
        await checkStatus(user.id);
        Alert.alert(
          '🎉 Welcome to Pro!',
          'Your subscription is now active. Enjoy 100 credits per month.',
          [{ text: 'Start Roasting!', onPress: () => router.back() }]
        );
      } else {
        // Purchase went through but entitlement not yet active —
        // webhook may still be processing
        Alert.alert(
          '✅ Purchase Received',
          'Your payment was received. Access will be activated shortly — please wait a moment and try refreshing.',
          [{ text: 'OK' }]
        );
        // Refresh after a short delay to pick up webhook update.
        // Store the timer ref so it can be cleared if the component unmounts.
        const t = setTimeout(() => {
          if (user) checkStatus(user.id);
        }, 3000);
        // Note: this timer is intentionally not stored in state — it fires once
        // and the component will typically still be mounted. The risk is very
        // low but acknowledged; a ref-based cleanup would require restructuring
        // the async handleSubscribe function.
        void t; // suppress unused-variable lint warning
      }
    } finally {
      setPurchasing(false);
    }
  };

  // ─── Restore ──────────────────────────────────────────────────────────────
  const handleRestore = async () => {
    if (!user) {
      Alert.alert('Sign In Required', 'Please sign in to restore purchases.');
      return;
    }

    if (Platform.OS !== 'android') {
      Alert.alert(
        'Restore Not Available',
        'Purchase restore is only available on Android in this version.'
      );
      return;
    }

    setRestoring(true);
    try {
      const result = await restorePurchases();

      if (!result.ok) {
        Alert.alert('Restore Failed', result.message);
        return;
      }

      // Refresh Supabase subscription from the server regardless of RC result —
      // the webhook is the source of truth
      await checkStatus(user.id);

      if (result.hasPro) {
        Alert.alert(
          '✅ Subscription Restored',
          'Your Pro subscription has been restored.',
          [{ text: 'Great!', onPress: () => router.back() }]
        );
      } else {
        Alert.alert(
          'No Active Subscription',
          'No active Pro subscription was found for this account. If you believe this is an error, contact support@roastmeai.app'
        );
      }
    } finally {
      setRestoring(false);
    }
  };

  // ─── Already Pro ─────────────────────────────────────────────────────────
  if (isPro) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.alreadyProWrap}>
          <Text style={styles.alreadyProEmoji}>✨</Text>
          <Text style={styles.alreadyProTitle}>You're already Pro!</Text>
          <Text style={styles.alreadyProDesc}>
            Enjoy your {PRO_MONTHLY_CREDITS} credits per month. Roast responsibly.
          </Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backBtnText}>Back to App</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ─── Display price: use localised price from RevenueCat if available ──────
  const displayPrice =
    proPackage?.product?.priceString ?? FALLBACK_PRICE;

  const isAnyLoading = purchasing || offeringsLoading;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Hero */}
        <View style={styles.hero}>
          <Text style={styles.heroEmoji}>🔥</Text>
          <Text style={styles.heroTitle}>Roast Me AI Pro</Text>
          <Text style={styles.heroSubtitle}>Level up your roasting game</Text>
        </View>

        {/* Pricing badge */}
        <View style={styles.priceBadge}>
          {offeringsLoading ? (
            <ActivityIndicator color="#FF6B2B" />
          ) : (
            <>
              <Text style={styles.priceAmount}>{displayPrice}</Text>
              <Text style={styles.pricePer}>/month</Text>
            </>
          )}
        </View>
        <Text style={styles.cancelNote}>Cancel anytime · No commitment</Text>

        {/* Offerings error */}
        {offeringsError && Platform.OS === 'android' && (
          <View style={styles.offeringsError}>
            <Text style={styles.offeringsErrorText}>{offeringsError}</Text>
            <TouchableOpacity onPress={loadOfferings} style={styles.retryBtn}>
              <Text style={styles.retryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Features */}
        <View style={styles.featuresBox}>
          {PRO_FEATURES.map((f) => (
            <View key={f.title} style={styles.featureRow}>
              <Text style={styles.featureEmoji}>{f.emoji}</Text>
              <View style={styles.featureText}>
                <Text style={styles.featureTitle}>{f.title}</Text>
                <Text style={styles.featureDesc}>{f.desc}</Text>
              </View>
              <Text style={styles.checkmark}>✓</Text>
            </View>
          ))}
        </View>

        {/* CTA */}
        {Platform.OS === 'android' ? (
          <TouchableOpacity
            style={[styles.subscribeBtn, isAnyLoading && styles.btnDisabled]}
            onPress={handleSubscribe}
            disabled={isAnyLoading}
            accessibilityRole="button"
            accessibilityLabel="Subscribe to Pro"
          >
            {purchasing ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <>
                <Text style={styles.subscribeBtnTitle}>Subscribe Now</Text>
                <Text style={styles.subscribeBtnSub}>{displayPrice}/month · Google Play</Text>
              </>
            )}
          </TouchableOpacity>
        ) : (
          <View style={styles.webNote}>
            <Text style={styles.webNoteText}>
              Subscriptions are available on the Android app.{'\n'}
              Web subscription checkout is coming soon.
            </Text>
          </View>
        )}

        {Platform.OS === 'android' && (
          <Text style={styles.storeNote}>
            Billed via Google Play. Cancel anytime in Play Store settings.
          </Text>
        )}

        {/* Restore */}
        {Platform.OS === 'android' && (
          <TouchableOpacity
            style={[styles.restoreBtn, restoring && styles.btnDisabled]}
            onPress={handleRestore}
            disabled={restoring}
          >
            {restoring ? (
              <ActivityIndicator color="#9CA3AF" size="small" />
            ) : (
              <Text style={styles.restoreBtnText}>Restore Purchases</Text>
            )}
          </TouchableOpacity>
        )}

        {/* Dev test — only shown in __DEV__ builds */}
        {__DEV__ && Platform.OS === 'android' && (
          <TouchableOpacity style={styles.devTestBtn} onPress={activateDevTest}>
            <Text style={styles.devTestBtnText}>⚙️ Dev Test (blocked in production)</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 24, paddingBottom: 60 },
  hero: { alignItems: 'center', marginBottom: 24 },
  heroEmoji: { fontSize: 56 },
  heroTitle: { fontSize: 30, fontWeight: '900', color: '#FFFFFF', marginTop: 10 },
  heroSubtitle: { fontSize: 16, color: '#9CA3AF', marginTop: 4 },
  priceBadge: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', marginBottom: 4, minHeight: 60 },
  priceAmount: { fontSize: 48, fontWeight: '900', color: '#FF6B2B' },
  pricePer: { fontSize: 18, color: '#9CA3AF', marginLeft: 4 },
  cancelNote: { color: '#6B7280', fontSize: 13, textAlign: 'center', marginBottom: 28 },
  offeringsError: {
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    padding: 14,
    marginBottom: 16,
    borderLeftWidth: 3,
    borderLeftColor: '#FF6B2B',
    gap: 10,
  },
  offeringsErrorText: { color: '#9CA3AF', fontSize: 13, lineHeight: 18 },
  retryBtn: { alignSelf: 'flex-start', backgroundColor: '#FF6B2B', borderRadius: 8, paddingVertical: 6, paddingHorizontal: 14 },
  retryBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  featuresBox: {
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    padding: 20,
    gap: 16,
    borderWidth: 1,
    borderColor: '#2D2D2D',
    marginBottom: 28,
  },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  featureEmoji: { fontSize: 22, width: 32 },
  featureText: { flex: 1 },
  featureTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  featureDesc: { color: '#9CA3AF', fontSize: 12, marginTop: 1 },
  checkmark: { color: '#FF6B2B', fontSize: 18, fontWeight: '900' },
  subscribeBtn: {
    backgroundColor: '#FF6B2B',
    borderRadius: 16,
    paddingVertical: 18,
    alignItems: 'center',
    shadowColor: '#FF6B2B',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 8,
  },
  subscribeBtnTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  subscribeBtnSub: { color: 'rgba(255,255,255,0.75)', fontSize: 13, marginTop: 2 },
  btnDisabled: { opacity: 0.6 },
  webNote: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  webNoteText: { color: '#9CA3AF', fontSize: 14, lineHeight: 22, textAlign: 'center' },
  storeNote: { color: '#6B7280', fontSize: 11, textAlign: 'center', marginTop: 10 },
  restoreBtn: { paddingVertical: 14, alignItems: 'center', marginTop: 12 },
  restoreBtnText: { color: '#9CA3AF', fontSize: 14 },
  devTestBtn: { paddingVertical: 10, alignItems: 'center', marginTop: 8, opacity: 0.5 },
  devTestBtnText: { color: '#6B7280', fontSize: 11 },
  alreadyProWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  alreadyProEmoji: { fontSize: 56, marginBottom: 16 },
  alreadyProTitle: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', marginBottom: 8 },
  alreadyProDesc: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 22, marginBottom: 28 },
  backBtn: { backgroundColor: '#FF6B2B', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 36 },
  backBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
});
