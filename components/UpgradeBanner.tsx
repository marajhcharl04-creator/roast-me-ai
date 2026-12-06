import { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { PRO_PRICE_USD, PRO_MONTHLY_CREDITS } from '@/lib/constants';

interface UpgradeBannerProps {
  onUpgrade: () => void;
  onDismiss?: () => void;
}

export default function UpgradeBanner({ onUpgrade, onDismiss }: UpgradeBannerProps) {
  const [visible, setVisible] = useState(true);

  if (!visible) return null;

  const handleDismiss = () => {
    setVisible(false);
    onDismiss?.();
  };

  const displayPrice = `$${PRO_PRICE_USD.toFixed(2)}`;

  return (
    <View style={styles.banner}>
      {onDismiss && (
        <TouchableOpacity
          style={styles.dismissBtn}
          onPress={handleDismiss}
          accessibilityLabel="Dismiss upgrade banner"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.dismissText}>✕</Text>
        </TouchableOpacity>
      )}

      <View style={styles.headerRow}>
        <Text style={styles.fireEmoji}>✨</Text>
        <Text style={styles.title}>Upgrade to Pro</Text>
      </View>

      <Text style={styles.desc}>
        Get {PRO_MONTHLY_CREDITS} credits/month, all 6 personalities, Roast Battles, and premium
        cards. Just {displayPrice}/month.
      </Text>

      <View style={styles.perksRow}>
        <Text style={styles.perk}>⚔️ Battles</Text>
        <Text style={styles.perk}>🎭 All personas</Text>
        <Text style={styles.perk}>🎴 Cards</Text>
      </View>

      <TouchableOpacity
        style={styles.ctaBtn}
        onPress={onUpgrade}
        accessibilityRole="button"
        accessibilityLabel={`Upgrade to Pro for ${displayPrice} per month`}
      >
        <Text style={styles.ctaBtnText}>Go Pro — {displayPrice}/month</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    padding: 20,
    marginBottom: 20,
    borderWidth: 1.5,
    // Orange-purple dual-color border via a split approach
    borderTopColor: '#FF6B2B',
    borderRightColor: '#8B5CF6',
    borderBottomColor: '#8B5CF6',
    borderLeftColor: '#FF6B2B',
    position: 'relative',
  },
  dismissBtn: {
    position: 'absolute',
    top: 12,
    right: 14,
    padding: 4,
    zIndex: 10,
  },
  dismissText: { color: '#6B7280', fontSize: 16, fontWeight: '700' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  fireEmoji: { fontSize: 22 },
  title: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  desc: { color: '#9CA3AF', fontSize: 13, lineHeight: 19, marginBottom: 14 },
  perksRow: { flexDirection: 'row', gap: 10, marginBottom: 16, flexWrap: 'wrap' },
  perk: {
    color: '#C4B5FD',
    fontSize: 12,
    backgroundColor: '#2D1F5E',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    fontWeight: '600',
  },
  ctaBtn: {
    backgroundColor: '#FF6B2B',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  ctaBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
