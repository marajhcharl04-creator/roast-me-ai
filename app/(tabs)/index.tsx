import { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { useRoast } from '@/hooks/useRoast';
import { ROAST_PERSONALITIES, ROAST_COSTS } from '@/lib/constants';
import CreditBadge from '@/components/CreditBadge';
import UpgradeBanner from '@/components/UpgradeBanner';
import { getPersonality } from '@/hooks/useRoast';

export default function HomeScreen() {
  const { user, profile } = useAuth();
  const { isPro, credits, checkStatus } = useSubscription();
  const { roasts, loadHistory, loading } = useRoast();
  const [refreshing, setRefreshing] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (user) {
      loadHistory(user.id);
      checkStatus(user.id);
    }
  }, [user?.id]);

  const onRefresh = async () => {
    setRefreshing(true);
    if (user) {
      await loadHistory(user.id);
      await checkStatus(user.id);
    }
    setRefreshing(false);
  };

  const displayName = profile?.display_name ?? profile?.username ?? user?.email?.split('@')[0] ?? 'Guest';

  const recentRoasts = roasts.slice(0, 3);

  // Today's roast count using UTC day boundary (consistent with server credit semantics).
  const todayUTCStart = new Date();
  todayUTCStart.setUTCHours(0, 0, 0, 0);
  const usedToday = roasts.filter((r) => new Date(r.created_at) >= todayUTCStart).length;

  const renderPersonality = ({ item }: { item: (typeof ROAST_PERSONALITIES)[number] }) => (
    <TouchableOpacity
      style={styles.personalityCard}
      onPress={() => router.push('/(tabs)/studio')}
      accessibilityLabel={`Use ${item.name}`}
    >
      <Image source={item.image} style={styles.personalityPortrait} resizeMode="cover" />
      <Text style={styles.personalityName}>{item.name}</Text>
      <Text style={styles.personalityDesc} numberOfLines={2}>
        {item.description}
      </Text>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#FF6B2B"
            colors={['#FF6B2B']}
          />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.welcome}>Welcome back,</Text>
            <Text style={styles.displayName}>{displayName} 👋</Text>
          </View>
          <CreditBadge credits={credits} isPro={isPro} />
        </View>

        {/* Usage stats card */}
        <View style={styles.statsCard}>
          <Text style={styles.statsTitle}>Today's Roasts</Text>
          <View style={styles.statsRow}>
            <View style={styles.statItem}>
              <Text style={styles.statValue}>{usedToday}</Text>
              <Text style={styles.statLabel}>used today</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statItem}>
              <Text style={styles.statValue}>{credits}</Text>
              <Text style={styles.statLabel}>credits left</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statItem}>
              <Text style={styles.statValue}>{roasts.length}</Text>
              <Text style={styles.statLabel}>all time</Text>
            </View>
          </View>
        </View>

        {/* Upgrade banner for free users */}
        {!isPro && !bannerDismissed && (
          <UpgradeBanner
            onUpgrade={() => router.push('/paywall')}
            onDismiss={() => setBannerDismissed(true)}
          />
        )}

        {/* Featured personalities — ScrollView avoids FlatList-in-ScrollView nesting */}
        <Text style={styles.sectionTitle}>🔥 Choose Your Roaster</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carousel}
        >
          {ROAST_PERSONALITIES.map((item) => renderPersonality({ item }))}
        </ScrollView>

        {/* Recent roasts */}
        <View style={styles.recentHeaderRow}>
          <Text style={styles.sectionTitle}>📜 Recent Roasts</Text>
          {recentRoasts.length > 0 && (
            <TouchableOpacity onPress={() => router.push('/(tabs)/history')}>
              <Text style={styles.seeAllText}>See all</Text>
            </TouchableOpacity>
          )}
        </View>

        {recentRoasts.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyEmoji}>🤡</Text>
            <Text style={styles.emptyText}>
              No roasts yet. Head to the Studio and get destroyed.
            </Text>
          </View>
        ) : (
          recentRoasts.map((r) => {
            const p = getPersonality(r.personality_id);
            return (
              <TouchableOpacity
                key={r.id}
                style={styles.recentCard}
                onPress={() => router.push({ pathname: '/roast-card', params: { roastId: r.id } })}
              >
                <View style={styles.recentTop}>
                  <Image source={p.image} style={styles.recentPortrait} resizeMode="cover" />
                  <Text style={styles.recentPersonality}>{p.name}</Text>
                  <Text style={styles.recentType}>
                    {r.roast_type === 'photo' ? '📷 Photo' : '✏️ Text'}
                  </Text>
                </View>
                <Text style={styles.recentText} numberOfLines={2}>
                  {r.selected_roast ?? r.roasts?.[0] ?? ''}
                </Text>
              </TouchableOpacity>
            );
          })
        )}

        {/* CTA */}
        <TouchableOpacity
          style={styles.ctaButton}
          onPress={() => router.push('/(tabs)/studio')}
          accessibilityRole="button"
          accessibilityLabel="Start a new roast"
        >
          <Text style={styles.ctaText}>🔥 Get Roasted</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  scroll: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  headerTextWrap: { flex: 1 },
  welcome: { color: '#9CA3AF', fontSize: 14 },
  displayName: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', marginTop: 2 },
  statsCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 18,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  statsTitle: { color: '#9CA3AF', fontSize: 13, fontWeight: '600', marginBottom: 12 },
  statsRow: { flexDirection: 'row', alignItems: 'center' },
  statItem: { flex: 1, alignItems: 'center' },
  statValue: { color: '#FFFFFF', fontSize: 26, fontWeight: '800' },
  statLabel: { color: '#9CA3AF', fontSize: 12, marginTop: 2 },
  statDivider: { width: 1, height: 36, backgroundColor: '#2D2D2D' },
  sectionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 14, marginTop: 8 },
  carousel: { paddingRight: 8, paddingBottom: 4 },
  personalityCard: {
    width: 150,
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 12,
    marginRight: 12,
    borderWidth: 1,
    borderColor: '#2D2D2D',
    alignItems: 'center',
  },
  personalityPortrait: {
    width: 72,
    height: 72,
    borderRadius: 36,
    marginBottom: 8,
  },
  personalityName: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', marginTop: 4, textAlign: 'center' },
  personalityDesc: { color: '#9CA3AF', fontSize: 12, marginTop: 4, lineHeight: 16, textAlign: 'center' },
  recentHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, marginTop: 8 },
  seeAllText: { color: '#FF6B2B', fontSize: 14, fontWeight: '600' },
  recentCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#FF6B2B',
  },
  recentTop: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  recentPortrait: { width: 28, height: 28, borderRadius: 14 },
  recentPersonality: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  recentType: { color: '#9CA3AF', fontSize: 12 },
  recentText: { color: '#D1D5DB', fontSize: 14, lineHeight: 20 },
  emptyBox: {
    alignItems: 'center',
    padding: 32,
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
  },
  emptyEmoji: { fontSize: 36, marginBottom: 8 },
  emptyText: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  ctaButton: {
    backgroundColor: '#FF6B2B',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 24,
  },
  ctaText: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
});
