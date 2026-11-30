import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { LOW_CREDITS_THRESHOLD } from '@/lib/constants';

interface CreditBadgeProps {
  credits: number;
  isPro: boolean;
  compact?: boolean;
}

export default function CreditBadge({ credits, isPro, compact = false }: CreditBadgeProps) {
  const router = useRouter();
  const isLow = credits < LOW_CREDITS_THRESHOLD;

  const handlePress = () => {
    if (!isPro) router.push('/paywall');
  };

  return (
    <TouchableOpacity
      style={[styles.badge, isPro && styles.badgePro, isLow && !isPro && styles.badgeLow]}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${credits} credits${isPro ? ' — Pro plan' : ' — Free plan'}`}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      {isPro && (
        <View style={styles.proTag}>
          <Text style={styles.proTagText}>PRO</Text>
        </View>
      )}
      <Text style={styles.flame}>🔥</Text>
      <Text style={[styles.creditsText, isLow && !isPro && styles.creditsLow]}>
        {credits}
      </Text>
      {!compact && (
        <Text style={styles.creditsLabel}>{isLow && !isPro ? ' — Low' : ''}</Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#1A1A1A',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#2D2D2D',
  },
  badgePro: {
    borderColor: '#8B5CF6',
    backgroundColor: '#1E1535',
  },
  badgeLow: {
    borderColor: '#FF6B2B',
    backgroundColor: '#2A1A0E',
  },
  proTag: {
    backgroundColor: '#8B5CF6',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    marginRight: 2,
  },
  proTagText: { color: '#FFFFFF', fontSize: 9, fontWeight: '900', letterSpacing: 0.5 },
  flame: { fontSize: 14 },
  creditsText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  creditsLow: { color: '#FF6B2B' },
  creditsLabel: { color: '#FF6B2B', fontSize: 11, fontWeight: '600' },
});
