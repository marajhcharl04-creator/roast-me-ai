import { useState } from 'react';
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
import { useSubscription } from '@/hooks/useSubscription';
import { PRO_MONTHLY_CREDITS, PRO_PRICE_ZAR } from '@/lib/constants';

const PRO_FEATURES = [
  { emoji: '🔥', title: `${PRO_MONTHLY_CREDITS} credits per month`, desc: 'Photo roasts, text roasts, and battles' },
  { emoji: '🎭', title: 'All 6 personalities', desc: 'African Auntie, Dramatic Ex, and more' },
  { emoji: '🎴', title: 'Premium roast cards', desc: 'Download & share with style' },
  { emoji: '⚔️', title: 'Roast Battles', desc: 'Challenge friends, let the community vote' },
  { emoji: '📊', title: 'Full history', desc: 'Keep all your roasts forever' },
  { emoji: '🏆', title: 'Battle badges', desc: 'Show off your win record' },
];

export default function PaywallScreen() {
  const { user } = useAuth();
  const { isPro, upgradeToPro, loading } = useSubscription();
  const router = useRouter();
  const [restoring, setRestoring] = useState(false);

  const handleSubscribe = async () => {
    if (!user) {
      router.push('/(auth)/login');
      return;
    }

    if (Platform.OS === 'android') {
      // TODO: Replace this with real Google Play billing via react-native-purchases
      // For now, simulate a successful subscription for development/testing
      Alert.alert(
        '🛍️ Google Play',
        'In production, this opens Google Play billing (R49/month).\n\nFor testing, tap "Activate Test" to simulate a Pro subscription.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Activate Test',
            onPress: async () => {
              const { error } = await upgradeToPro(user.id, 'pro_monthly');
              if (error) {
                Alert.alert('Error', error);
              } else {
                Alert.alert('🎉 Pro Activated!', 'Your test Pro subscription is active.', [
                  { text: 'Let\'s Go!', onPress: () => router.back() },
                ]);
              }
            },
          },
        ]
      );
    } else if (Platform.OS === 'web') {
      // TODO: Integrate Stripe / Yoco / PayStack checkout
      Alert.alert(
        '💳 Web Payment',
        `Web payment integration (Stripe / Yoco) will be added here.\n\nPrice: R${PRO_PRICE_ZAR}/month\n\nFor now, tap "Test Mode" to activate Pro.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Test Mode',
            onPress: async () => {
              const { error } = await upgradeToPro(user.id, 'pro_monthly_web');
              if (error) {
                Alert.alert('Error', error);
              } else {
                Alert.alert('🎉 Pro Activated!', 'Your test Pro subscription is active.', [
                  { text: 'Let\'s Go!', onPress: () => router.back() },
                ]);
              }
            },
          },
        ]
      );
    } else {
      // iOS — react-native-purchases StoreKit integration would go here
      Alert.alert(
        'iOS Billing',
        'App Store billing (react-native-purchases) will be configured here.\n\nThis app is currently targeting Android & Web.',
        [{ text: 'OK' }]
      );
    }
  };

  const handleRestore = () => {
    setRestoring(true);
    // TODO: Real restore via react-native-purchases
    setTimeout(() => {
      setRestoring(false);
      Alert.alert(
        'Restore Purchases',
        isPro
          ? 'Your Pro subscription is active.'
          : 'No active subscription found. If you believe this is an error, contact support@roastmeai.app'
      );
    }, 1200);
  };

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

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Hero */}
        <View style={styles.hero}>
          <Text style={styles.heroEmoji}>🔥</Text>
          <Text style={styles.heroTitle}>Roast Me AI Pro</Text>
          <Text style={styles.heroSubtitle}>
            Level up your roasting game
          </Text>
        </View>

        {/* Pricing badge */}
        <View style={styles.priceBadge}>
          <Text style={styles.priceAmount}>R{PRO_PRICE_ZAR}</Text>
          <Text style={styles.pricePer}>/month</Text>
        </View>
        <Text style={styles.cancelNote}>Cancel anytime · No commitment</Text>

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
        <TouchableOpacity
          style={[styles.subscribeBtn, loading && styles.btnDisabled]}
          onPress={handleSubscribe}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Subscribe to Pro"
        >
          {loading ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <>
              <Text style={styles.subscribeBtnTitle}>Subscribe Now</Text>
              <Text style={styles.subscribeBtnSub}>R{PRO_PRICE_ZAR}/month</Text>
            </>
          )}
        </TouchableOpacity>

        {Platform.OS === 'android' && (
          <Text style={styles.storeNote}>
            Billed via Google Play. Cancel anytime in Play Store settings.
          </Text>
        )}
        {Platform.OS === 'web' && (
          <Text style={styles.storeNote}>
            Secure payment via web checkout. Cancel anytime in your profile settings.
          </Text>
        )}

        {/* Restore */}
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
  priceBadge: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', marginBottom: 4 },
  priceAmount: { fontSize: 48, fontWeight: '900', color: '#FF6B2B' },
  pricePer: { fontSize: 18, color: '#9CA3AF', marginLeft: 4 },
  cancelNote: { color: '#6B7280', fontSize: 13, textAlign: 'center', marginBottom: 28 },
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
  storeNote: { color: '#6B7280', fontSize: 11, textAlign: 'center', marginTop: 10 },
  restoreBtn: {
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 12,
  },
  restoreBtnText: { color: '#9CA3AF', fontSize: 14 },
  alreadyProWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  alreadyProEmoji: { fontSize: 56, marginBottom: 16 },
  alreadyProTitle: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', marginBottom: 8 },
  alreadyProDesc: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 22, marginBottom: 28 },
  backBtn: { backgroundColor: '#FF6B2B', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 36 },
  backBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
});
