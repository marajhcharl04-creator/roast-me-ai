import { useEffect, useCallback, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useRoast } from '@/hooks/useRoast';
import RoastCard from '@/components/RoastCard';
import { supabase } from '@/lib/supabase';
import type { Roast } from '@/lib/types';

export default function HistoryScreen() {
  const { user, profile } = useAuth();
  const { roasts, loading, error, loadHistory } = useRoast();
  const [refreshing, setRefreshing] = useState(false);
  // image_path → signed URL (private bucket, so we must sign)
  // null value = previously attempted and failed — do not retry
  const [signedUrls, setSignedUrls] = useState<Record<string, string | null>>({});
  const router = useRouter();

  // Generate signed URLs (1 hour validity) for all roasts with images.
  // Failures are recorded as null so they are not retried on every render.
  const loadSignedUrls = useCallback(async (items: Roast[]) => {
    const paths = items
      .map((r) => r.image_path)
      .filter((p): p is string => typeof p === 'string' && p.length > 0 && !(p in signedUrls));
    if (paths.length === 0) return;

    const results = await Promise.all(
      paths.map(async (p) => {
        const { data, error } = await supabase.storage
          .from('roast-images')
          .createSignedUrl(p, 3600);
        return { path: p, url: error ? null : (data?.signedUrl ?? null) };
      })
    );
    setSignedUrls((prev) => {
      const next = { ...prev };
      results.forEach(({ path, url }) => { next[path] = url; });
      return next;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally no dep on signedUrls — we check it inside the callback

  useEffect(() => {
    if (user) loadHistory(user.id);
  }, [user?.id]);

  // Generate signed URLs whenever the roasts list changes.
  // loadSignedUrls is stable (no deps) so this effect only re-runs on
  // new roasts — not on every URL state update (P5-2).
  useEffect(() => {
    if (roasts.length > 0) loadSignedUrls(roasts);
  }, [roasts]); // eslint-disable-line react-hooks/exhaustive-deps

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (user) await loadHistory(user.id);
    setRefreshing(false);
  }, [user?.id]);

  const renderItem = ({ item }: { item: Roast }) => (
    <RoastCard
      roastText={item.selected_roast ?? item.roasts?.[0] ?? ''}
      personalityId={item.personality_id}
      timestamp={item.created_at}
      showActions
      photoUrl={item.image_path ? (signedUrls[item.image_path] ?? null) : null}
      onOpen={() => router.push({ pathname: '/roast-card', params: { roastId: item.id } })}
    />
  );

  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyEmoji}>🔒</Text>
          <Text style={styles.emptyTitle}>Sign in to see your history</Text>
          <TouchableOpacity
            style={styles.cta}
            onPress={() => router.push('/(auth)/login')}
          >
            <Text style={styles.ctaText}>Sign In</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>📜 Roast History</Text>
        <Text style={styles.count}>{roasts.length} roasts</Text>
      </View>

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {loading && roasts.length === 0 ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>Loading your roasts…</Text>
        </View>
      ) : (
        <FlatList
          data={roasts}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#FF6B2B"
              colors={['#FF6B2B']}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyEmoji}>🤡</Text>
              <Text style={styles.emptyTitle}>No roasts yet</Text>
              <Text style={styles.emptyText}>
                You haven't been destroyed recently. Let's fix that.
              </Text>
              <TouchableOpacity
                style={styles.cta}
                onPress={() => router.push('/(tabs)/studio')}
              >
                <Text style={styles.ctaText}>🔥 Get Roasted</Text>
              </TouchableOpacity>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  title: { fontSize: 24, fontWeight: '800', color: '#FFFFFF' },
  count: { color: '#9CA3AF', fontSize: 13 },
  listContent: { paddingHorizontal: 20, paddingBottom: 40 },
  errorBox: {
    marginHorizontal: 20,
    marginBottom: 10,
    backgroundColor: '#3A1515',
    borderRadius: 8,
    padding: 12,
    borderLeftWidth: 3,
    borderLeftColor: '#FF4444',
  },
  errorText: { color: '#FF8888', fontSize: 13 },
  emptyWrap: { alignItems: 'center', padding: 40, justifyContent: 'center', flex: 1 },
  emptyEmoji: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 6 },
  emptyText: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 20 },
  cta: { backgroundColor: '#FF6B2B', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 28 },
  ctaText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
