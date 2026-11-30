import { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { useRoast } from '@/hooks/useRoast';
import { ROAST_PERSONALITIES, ROAST_COSTS } from '@/lib/constants';
import { supabase } from '@/lib/supabase';
import { getPersonality } from '@/hooks/useRoast';
import type { RoastBattle } from '@/lib/types';

export default function BattleScreen() {
  const { user, profile } = useAuth();
  const { isPro, credits, canAfford, checkStatus } = useSubscription();
  const { roasts, loadHistory } = useRoast();
  const router = useRouter();

  const [battles, setBattles] = useState<RoastBattle[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // New battle form
  const [opponentUsername, setOpponentUsername] = useState('');
  const [selectedPersonalityId, setSelectedPersonalityId] = useState(ROAST_PERSONALITIES[0].id);
  const [openingRoast, setOpeningRoast] = useState('');
  const [sending, setSending] = useState(false);

  const loadBattles = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const { data, error: err } = await supabase
        .from('roast_battles')
        .select('*')
        .or(`challenger_id.eq.${user.id},opponent_id.eq.${user.id}`)
        .order('created_at', { ascending: false });
      if (err) throw err;
      setBattles((data ?? []) as RoastBattle[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load battles.');
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (user) {
      loadBattles();
      loadHistory(user.id);
      checkStatus(user.id);
    }
  }, [user?.id]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadBattles();
    setRefreshing(false);
  };

  const handleCreateBattle = async () => {
    if (!user) {
      router.push('/(auth)/login');
      return;
    }
    if (!isPro) {
      router.push('/paywall');
      return;
    }
    if (!opponentUsername.trim()) {
      Alert.alert('Missing Info', 'Enter a username to challenge.');
      return;
    }
    if (!openingRoast.trim() || openingRoast.trim().length < 10) {
      Alert.alert('Weak Opening', 'Your opening roast must be at least 10 characters. Make it count.');
      return;
    }
    if (!canAfford('battle')) {
      Alert.alert('Not Enough Credits', `Battles cost ${ROAST_COSTS.battle} credits.`);
      return;
    }

    setSending(true);
    try {
      // Look up opponent by username
      const { data: opponent, error: oppErr } = await supabase
        .from('profiles')
        .select('id')
        .eq('username', opponentUsername.trim().toLowerCase())
        .maybeSingle();
      if (oppErr) throw oppErr;
      if (!opponent) {
        Alert.alert('User Not Found', `No user found with username "@${opponentUsername}".`);
        return;
      }
      if (opponent.id === user.id) {
        Alert.alert('Nice Try', 'You cannot battle yourself. Or can you? No. No you cannot.');
        return;
      }

      // Create battle (pending — opponent must accept)
      const { error: insertErr } = await supabase.from('roast_battles').insert({
        challenger_id: user.id,
        opponent_id: opponent.id,
        status: 'pending',
        challenger_votes: 0,
        opponent_votes: 0,
        // Opening roast stored as challenger's roast reference is created after
        // opponent accepts; opening line stored in pending invite metadata via roast.
      });
      if (insertErr) throw insertErr;

      // Create a roast record for the opening roast so it can be linked
      // (simplified: the pending battle contains the challenge context)
      await supabase.from('usage_records').insert({
        user_id: user.id,
        action_type: 'battle_invite',
        credits_used: 0,
        metadata: {
          opponent_username: opponentUsername.trim().toLowerCase(),
          personality_id: selectedPersonalityId,
          opening_roast: openingRoast.trim(),
        },
      });

      Alert.alert(
        '⚔️ Challenge Sent!',
        `Your battle invite to @${opponentUsername} has been sent. May the best roaster win.`
      );
      setOpponentUsername('');
      setOpeningRoast('');
      loadBattles();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to create battle.');
    } finally {
      setSending(false);
    }
  };

  // ─── Paywall for free users ─────────────────────────────────────────────
  if (user && !isPro) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.upgradeWrap}>
          <Text style={styles.upgradeEmoji}>⚔️</Text>
          <Text style={styles.upgradeTitle}>Roast Battles</Text>
          <Text style={styles.upgradeDesc}>
            Challenge friends to head-to-head roast battles. The community votes. The loser
            lives in shame. Pro members only.
          </Text>
          <View style={styles.upgradeFeatures}>
            <Text style={styles.upgradeFeature}>⚔️ Head-to-head battles</Text>
            <Text style={styles.upgradeFeature}>🗳️ Community voting</Text>
            <Text style={styles.upgradeFeature}>🏆 Winner badges & bragging rights</Text>
            <Text style={styles.upgradeFeature}>🔥 {ROAST_COSTS.battle} credits per battle</Text>
          </View>
          <TouchableOpacity
            style={styles.upgradeBtn}
            onPress={() => router.push('/paywall')}
          >
            <Text style={styles.upgradeBtnText}>Upgrade to Pro — R49/month</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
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
        <Text style={styles.title}>⚔️ Roast Battles</Text>

        {/* Credits */}
        <View style={styles.creditRow}>
          <Text style={styles.creditText}>🔥 {credits} credits</Text>
        </View>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Active battles */}
        <Text style={styles.sectionTitle}>Active Battles</Text>
        {loading && battles.length === 0 ? (
          <ActivityIndicator color="#FF6B2B" style={styles.loader} />
        ) : battles.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              No battles yet. Challenge someone below and settle it like roasters.
            </Text>
          </View>
        ) : (
          battles.map((b) => (
            <View key={b.id} style={styles.battleCard}>
              <View style={styles.battleHeader}>
                <Text style={styles.battleStatus}>
                  {b.status === 'pending' ? '⏳ Pending' : b.status === 'active' ? '🔥 Live' : '🏁 Completed'}
                </Text>
                <Text style={styles.battleDate}>
                  {new Date(b.created_at).toLocaleDateString()}
                </Text>
              </View>
              <View style={styles.battleRoastRow}>
                <View style={styles.battleRoastSide}>
                  <Text style={styles.battleSideLabel}>
                    {b.challenger_id === user?.id ? 'You' : 'Challenger'}
                  </Text>
                  <Text style={styles.battleVotes}>🗳️ {b.challenger_votes}</Text>
                </View>
                <View style={styles.vsWrap}>
                  <Text style={styles.vsText}>VS</Text>
                </View>
                <View style={[styles.battleRoastSide, styles.battleRoastSideRight]}>
                  <Text style={[styles.battleSideLabel, styles.textRight]}>
                    {b.opponent_id === user?.id ? 'You' : 'Opponent'}
                  </Text>
                  <Text style={[styles.battleVotes, styles.textRight]}>🗳️ {b.opponent_votes}</Text>
                </View>
              </View>
              {b.status === 'completed' && b.winner_id && (
                <View style={styles.winnerBadge}>
                  <Text style={styles.winnerText}>
                    🏆 Winner: {b.winner_id === user?.id ? 'You' : 'Opponent'}
                  </Text>
                </View>
              )}
            </View>
          ))
        )}

        {/* Create battle */}
        <Text style={styles.sectionTitle}>Create New Battle</Text>
        <View style={styles.formCard}>
          <Text style={styles.formLabel}>Opponent Username</Text>
          <TextInput
            style={styles.input}
            placeholder="@username"
            placeholderTextColor="#9CA3AF"
            value={opponentUsername}
            onChangeText={setOpponentUsername}
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={styles.formLabel}>Your Personality</Text>
          <View style={styles.personalityRow}>
            {ROAST_PERSONALITIES.map((p) => (
              <TouchableOpacity
                key={p.id}
                style={[
                  styles.personalityChip,
                  selectedPersonalityId === p.id && styles.personalityChipActive,
                ]}
                onPress={() => setSelectedPersonalityId(p.id)}
              >
                <Text style={styles.personalityChipEmoji}>{p.emoji}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.selectedPersonalityName}>
            {getPersonality(selectedPersonalityId).name}
          </Text>

          <Text style={styles.formLabel}>Opening Roast</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            placeholder="Fire your opening shot... (10+ characters)"
            placeholderTextColor="#9CA3AF"
            value={openingRoast}
            onChangeText={setOpeningRoast}
            multiline
            maxLength={300}
            textAlignVertical="top"
          />

          <TouchableOpacity
            style={[styles.sendBtn, sending && styles.sendBtnDisabled]}
            onPress={handleCreateBattle}
            disabled={sending}
          >
            {sending ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.sendBtnText}>⚔️ Send Challenge ({ROAST_COSTS.battle} credits)</Text>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 20, paddingBottom: 60 },
  title: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', marginBottom: 12 },
  creditRow: { marginBottom: 16 },
  creditText: { color: '#FF6B2B', fontSize: 15, fontWeight: '700' },
  sectionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginTop: 20, marginBottom: 12 },
  errorBox: {
    backgroundColor: '#3A1515',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
    borderLeftWidth: 3,
    borderLeftColor: '#FF4444',
  },
  errorText: { color: '#FF8888', fontSize: 13 },
  loader: { marginVertical: 24 },
  emptyBox: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    marginBottom: 8,
  },
  emptyText: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  battleCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  battleHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
  battleStatus: { color: '#FF6B2B', fontSize: 13, fontWeight: '700' },
  battleDate: { color: '#6B7280', fontSize: 12 },
  battleRoastRow: { flexDirection: 'row', alignItems: 'center' },
  battleRoastSide: { flex: 1 },
  battleRoastSideRight: { alignItems: 'flex-end' },
  battleSideLabel: { color: '#9CA3AF', fontSize: 12, fontWeight: '600' },
  battleVotes: { color: '#FFFFFF', fontSize: 16, fontWeight: '700', marginTop: 4 },
  textRight: { textAlign: 'right' },
  vsWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#2A1A0E',
    borderWidth: 2,
    borderColor: '#FF6B2B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vsText: { color: '#FF6B2B', fontSize: 14, fontWeight: '900' },
  winnerBadge: {
    marginTop: 14,
    backgroundColor: '#2A1A0E',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FF6B2B',
  },
  winnerText: { color: '#FF6B2B', fontWeight: '700', fontSize: 14 },
  formCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  formLabel: { color: '#9CA3AF', fontSize: 13, fontWeight: '600', marginBottom: 6, marginTop: 12 },
  input: {
    backgroundColor: '#0F0F0F',
    color: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  textArea: { minHeight: 90, lineHeight: 21 },
  personalityRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  personalityChip: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#0F0F0F',
    borderWidth: 1.5,
    borderColor: '#2D2D2D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  personalityChipActive: { borderColor: '#FF6B2B', backgroundColor: '#2A1A0E' },
  personalityChipEmoji: { fontSize: 20 },
  selectedPersonalityName: { color: '#FF6B2B', fontSize: 12, marginTop: 6 },
  sendBtn: {
    backgroundColor: '#FF6B2B',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 18,
  },
  sendBtnDisabled: { opacity: 0.6 },
  sendBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
  upgradeWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  upgradeEmoji: { fontSize: 56, marginBottom: 16 },
  upgradeTitle: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', marginBottom: 10 },
  upgradeDesc: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 21, marginBottom: 24 },
  upgradeFeatures: { alignSelf: 'stretch', marginBottom: 28, gap: 8 },
  upgradeFeature: { color: '#D1D5DB', fontSize: 14, paddingLeft: 8 },
  upgradeBtn: { backgroundColor: '#8B5CF6', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 32 },
  upgradeBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
