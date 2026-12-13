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
  Modal,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { ROAST_PERSONALITIES, ROAST_COSTS } from '@/lib/constants';
import { supabase } from '@/lib/supabase';
import { getPersonality } from '@/hooks/useRoast';
import { shareRoastText, getAppLink } from '@/lib/sharing';
import type { RoastBattle } from '@/lib/types';

// ─── Enriched battle type (includes profile + vote info) ─────────────────────
type BattleWithDetails = RoastBattle & {
  challenger_username?: string;
  opponent_username?: string;
  user_has_voted?: boolean;
};

export default function BattleScreen() {
  const { user } = useAuth();
  const { isPro, credits, canAfford, refreshCredits } = useSubscription();
  const router = useRouter();

  const [battles, setBattles] = useState<BattleWithDetails[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ─── Create battle form ────────────────────────────────────────────────────
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [opponentUsername, setOpponentUsername] = useState('');
  const [selectedPersonalityId, setSelectedPersonalityId] = useState(ROAST_PERSONALITIES[0].id);
  const [openingRoast, setOpeningRoast] = useState('');
  const [sending, setSending] = useState(false);

  // ─── Accept battle modal ───────────────────────────────────────────────────
  const [acceptBattleId, setAcceptBattleId] = useState<string | null>(null);
  const [acceptPersonalityId, setAcceptPersonalityId] = useState(ROAST_PERSONALITIES[0].id);
  const [acceptRoast, setAcceptRoast] = useState('');
  const [accepting, setAccepting] = useState(false);

  // ─── Voting ────────────────────────────────────────────────────────────────
  const [voting, setVoting] = useState<string | null>(null); // battleId being voted on

  const loadBattles = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      // ── Load user's own battles (participant view) ────────────────────────
      const { data: myBattles, error: err } = await supabase
        .from('roast_battles')
        .select('*')
        .or(`challenger_id.eq.${user.id},opponent_id.eq.${user.id}`)
        .order('created_at', { ascending: false });
      if (err) throw err;

      // ── C3: Also load active battles the user can vote in ─────────────────
      // The battles_select_active_voting policy (migration 008) makes these readable.
      const { data: publicBattles } = await supabase
        .from('roast_battles')
        .select('*')
        .eq('status', 'active')
        .not('challenger_id', 'eq', user.id)
        .not('opponent_id', 'eq', user.id)
        .gt('voting_closes_at', new Date().toISOString())
        .order('voting_opens_at', { ascending: false })
        .limit(20);

      // Merge: own battles first, then public ones (deduplicate by id)
      const ownIds = new Set((myBattles ?? []).map((b: { id: string }) => b.id));
      const merged = [
        ...(myBattles ?? []),
        ...(publicBattles ?? []).filter((b: { id: string }) => !ownIds.has(b.id)),
      ] as BattleWithDetails[];

      // Enrich with usernames
      const userIds = new Set<string>();
      merged.forEach((b) => { userIds.add(b.challenger_id); userIds.add(b.opponent_id); });

      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, username')
        .in('id', [...userIds]);

      const profileMap: Record<string, string> = {};
      (profiles ?? []).forEach((p: { id: string; username: string }) => {
        profileMap[p.id] = p.username;
      });

      // Check if current user has already voted in active battles
      const activeBattleIds = merged
        .filter((b) => b.status === 'active')
        .map((b) => b.id);

      let votedBattleIds = new Set<string>();
      if (activeBattleIds.length > 0) {
        const { data: myVotes } = await supabase
          .from('battle_votes')
          .select('battle_id')
          .eq('voter_id', user.id)
          .in('battle_id', activeBattleIds);
        votedBattleIds = new Set((myVotes ?? []).map((v: { battle_id: string }) => v.battle_id));
      }

      setBattles(merged.map((b) => ({
        ...b,
        challenger_username: profileMap[b.challenger_id] ?? 'Unknown',
        opponent_username: profileMap[b.opponent_id] ?? 'Unknown',
        user_has_voted: votedBattleIds.has(b.id),
      })));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load battles.');
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (user) loadBattles();
  }, [user?.id]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadBattles();
    setRefreshing(false);
  };

  // ─── Create battle ─────────────────────────────────────────────────────────
  const handleCreateBattle = async () => {
    if (!user) { router.push('/(auth)/login'); return; }
    if (!opponentUsername.trim()) {
      Alert.alert('Missing Info', 'Enter a username to challenge.'); return;
    }
    if (openingRoast.trim().length < 10) {
      Alert.alert('Weak Opening', 'Your opening roast must be at least 10 characters. Make it count.'); return;
    }
    if (!canAfford('battle')) {
      Alert.alert('Not Enough Credits', `Battles cost ${ROAST_COSTS.battle} credits.`); return;
    }

    setSending(true);
    try {
      const { data: opponent, error: oppErr } = await supabase
        .from('profiles')
        .select('id')
        .eq('username', opponentUsername.trim().toLowerCase())
        .maybeSingle();
      if (oppErr) throw oppErr;
      if (!opponent) {
        Alert.alert('User Not Found', `No user found with username "@${opponentUsername}".`); return;
      }
      if (opponent.id === user.id) {
        Alert.alert('Nice Try', 'You cannot battle yourself.'); return;
      }

      const { error: insertErr } = await supabase.from('roast_battles').insert({
        challenger_id: user.id,
        opponent_id: opponent.id,
        status: 'pending',
        challenger_votes: 0,
        opponent_votes: 0,
        // Store opening roast and personality in the battle row (migration 004)
        challenger_opening_roast: openingRoast.trim(),
        challenger_personality_id: selectedPersonalityId,
      });
      if (insertErr) throw insertErr;

      Alert.alert(
        '⚔️ Challenge Sent!',
        `Your battle invite to @${opponentUsername} has been sent.\n\nCredits (${ROAST_COSTS.battle} each) will be deducted when your opponent accepts.`,
      );
      setOpponentUsername('');
      setOpeningRoast('');
      setShowCreateForm(false);
      // No credit deduction here — happens server-side in accept_battle()
      loadBattles();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to create battle.');
    } finally {
      setSending(false);
    }
  };

  // ─── Accept battle ─────────────────────────────────────────────────────────
  const handleAcceptBattle = async () => {
    if (!acceptBattleId) return;
    if (acceptRoast.trim().length < 10) {
      Alert.alert('Too Short', 'Your counter-roast must be at least 10 characters.'); return;
    }
    setAccepting(true);
    try {
      const { error: err } = await supabase.rpc('accept_battle', {
        p_battle_id: acceptBattleId,
        p_opponent_roast: acceptRoast.trim(),
        p_opponent_personality_id: acceptPersonalityId,
      });
      if (err) throw err;
      setAcceptBattleId(null);
      setAcceptRoast('');
      Alert.alert('⚔️ Battle Accepted!', 'Voting is now open for 24 hours. May the best roast win.');
      if (user) await refreshCredits(user.id);
      loadBattles();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to accept battle.');
    } finally {
      setAccepting(false);
    }
  };

  // ─── Decline battle ────────────────────────────────────────────────────────
  const handleDeclineBattle = (battleId: string, challengerUsername?: string) => {
    Alert.alert(
      'Decline Battle',
      `Are you sure you want to decline @${challengerUsername ?? 'challenger'}'s roast battle?`,
      [
        { text: 'No', style: 'cancel' },
        {
          text: 'Decline',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error: err } = await supabase.rpc('decline_battle', {
                p_battle_id: battleId,
              });
              if (err) throw err;
              loadBattles();
            } catch (err) {
              Alert.alert('Error', 'Failed to decline battle.');
            }
          },
        },
      ],
    );
  };

  // ─── Cast vote ─────────────────────────────────────────────────────────────
  const handleVote = async (battle: BattleWithDetails, votedFor: string) => {
    if (!user) return;
    if (battle.user_has_voted) {
      Alert.alert('Already Voted', 'You have already voted in this battle.'); return;
    }
    setVoting(battle.id);
    try {
      const { error: err } = await supabase.rpc('cast_battle_vote', {
        p_battle_id: battle.id,
        p_voted_for: votedFor,
      });
      if (err) throw err;
      loadBattles();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cast vote.';
      Alert.alert('Vote Failed', msg);
    } finally {
      setVoting(null);
    }
  };

  // ─── Paywall gate ──────────────────────────────────────────────────────────
  if (user && !isPro) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.upgradeWrap}>
          <Text style={styles.upgradeEmoji}>⚔️</Text>
          <Text style={styles.upgradeTitle}>Roast Battles</Text>
          <Text style={styles.upgradeDesc}>
            Challenge friends to head-to-head roast battles. The community votes. The loser lives
            in shame. Pro members only.
          </Text>
          <View style={styles.upgradeFeatures}>
            <Text style={styles.upgradeFeature}>⚔️ Head-to-head battles</Text>
            <Text style={styles.upgradeFeature}>🗳️ Community voting</Text>
            <Text style={styles.upgradeFeature}>🏆 Winner badges &amp; bragging rights</Text>
            <Text style={styles.upgradeFeature}>🔥 {ROAST_COSTS.battle} credits per battle</Text>
          </View>
          <TouchableOpacity style={styles.upgradeBtn} onPress={() => router.push('/paywall')}>
            <Text style={styles.upgradeBtnText}>Upgrade to Pro — $1.99/month</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ─── Unauthenticated ───────────────────────────────────────────────────────
  if (!user) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.upgradeWrap}>
          <Text style={styles.upgradeEmoji}>⚔️</Text>
          <Text style={styles.upgradeTitle}>Roast Battles</Text>
          <Text style={styles.upgradeDesc}>Sign in to challenge friends and vote on battles.</Text>
          <TouchableOpacity style={styles.upgradeBtn} onPress={() => router.push('/(auth)/login')}>
            <Text style={styles.upgradeBtnText}>Sign In</Text>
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
        {/* Header */}
        <View style={styles.headerRow}>
          <Text style={styles.title}>⚔️ Roast Battles</Text>
          <TouchableOpacity
            style={styles.newBattleBtn}
            onPress={() => setShowCreateForm((v) => !v)}
          >
            <Text style={styles.newBattleBtnText}>{showCreateForm ? '✕ Cancel' : '+ New'}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.creditRow}>
          <Text style={styles.creditText}>🔥 {credits} credits</Text>
        </View>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* ─── Create battle form ─────────────────────────────────────────── */}
        {showCreateForm && (
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>⚔️ Create a Challenge</Text>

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
                  accessibilityRole="button"
                  accessibilityLabel={p.name}
                  accessibilityState={{ selected: selectedPersonalityId === p.id }}
                >
                  <Image
                    source={p.image}
                    style={styles.personalityChipImg}
                    resizeMode="cover"
                  />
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
            <Text style={styles.charCount}>{openingRoast.length}/300</Text>

            <TouchableOpacity
              style={[styles.sendBtn, sending && styles.sendBtnDisabled]}
              onPress={handleCreateBattle}
              disabled={sending}
            >
              {sending ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.sendBtnText}>
                  ⚔️ Send Challenge (credits deducted on accept)
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* ─── Pending invites (opponent) ─────────────────────────────────── */}
        {battles.some((b) => b.status === 'pending' && b.opponent_id === user.id) && (
          <>
            <Text style={styles.sectionTitle}>📬 Challenges For You</Text>
            {battles
              .filter((b) => b.status === 'pending' && b.opponent_id === user.id)
              .map((b) => (
                <View key={b.id} style={[styles.battleCard, styles.battleCardPending]}>
                  <View style={styles.battleHeader}>
                    <Text style={styles.battleStatus}>⏳ Pending</Text>
                    <Text style={styles.battleDate}>
                      {new Date(b.created_at).toLocaleDateString()}
                    </Text>
                  </View>

                  <Text style={styles.challengerLabel}>
                    @{b.challenger_username} challenges you:
                  </Text>

                  {b.challenger_opening_roast ? (
                    <View style={styles.openingRoastBox}>
                        <View style={styles.openingRoastPersonalityRow}>
                          <Image
                            source={getPersonality(b.challenger_personality_id ?? '').image}
                            style={styles.battlePersonalityThumb}
                          />
                          <Text style={styles.openingRoastPersonality}>
                            {getPersonality(b.challenger_personality_id ?? '').name}
                          </Text>
                        </View>
                      <Text style={styles.openingRoastText}>"{b.challenger_opening_roast}"</Text>
                    </View>
                  ) : null}

                  <View style={styles.battleActions}>
                    <TouchableOpacity
                      style={styles.acceptBtn}
                      onPress={() => {
                        setAcceptBattleId(b.id);
                        setAcceptRoast('');
                      }}
                    >
                      <Text style={styles.acceptBtnText}>⚔️ Accept &amp; Counter</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.declineBtn}
                      onPress={() => handleDeclineBattle(b.id, b.challenger_username)}
                    >
                      <Text style={styles.declineBtnText}>✕ Decline</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
          </>
        )}

        {/* ─── Outgoing pending challenges ───────────────────────────────── */}
        {battles.some((b) => b.status === 'pending' && b.challenger_id === user.id) && (
          <>
            <Text style={styles.sectionTitle}>📤 Sent Challenges</Text>
            {battles
              .filter((b) => b.status === 'pending' && b.challenger_id === user.id)
              .map((b) => (
                <View key={b.id} style={[styles.battleCard, styles.battleCardPending]}>
                  <View style={styles.battleHeader}>
                    <Text style={styles.battleStatus}>⏳ Awaiting @{b.opponent_username}</Text>
                    <Text style={styles.battleDate}>
                      {new Date(b.created_at).toLocaleDateString()}
                    </Text>
                  </View>
                  {b.challenger_opening_roast ? (
                    <View style={styles.openingRoastBox}>
                      <Text style={styles.openingRoastText}>"{b.challenger_opening_roast}"</Text>
                    </View>
                  ) : null}
                </View>
              ))}
          </>
        )}

        {/* ─── Active battles (voting) ────────────────────────────────────── */}
        {battles.some((b) => b.status === 'active') && (
          <>
            <Text style={styles.sectionTitle}>🔥 Live Battles — Vote Now</Text>
            {battles
              .filter((b) => b.status === 'active')
              .map((b) => {
                const isParticipant =
                  b.challenger_id === user.id || b.opponent_id === user.id;
                const votingClosed =
                  b.voting_closes_at ? new Date(b.voting_closes_at) < new Date() : false;
                const totalVotes = b.challenger_votes + b.opponent_votes;
                const challengerPct =
                  totalVotes > 0 ? Math.round((b.challenger_votes / totalVotes) * 100) : 50;
                const opponentPct = 100 - challengerPct;

                return (
                  <View key={b.id} style={styles.battleCard}>
                    <View style={styles.battleHeader}>
                      <Text style={styles.battleStatus}>🔥 Live</Text>
                      {b.voting_closes_at && (
                        <Text style={styles.battleDate}>
                          Ends: {new Date(b.voting_closes_at).toLocaleString()}
                        </Text>
                      )}
                    </View>

                    {/* Roasts side-by-side */}
                    <View style={styles.battleRoastRow}>
                      <View style={styles.battleSide}>
                        <Text style={styles.battleSideUser}>
                          {b.challenger_id === user.id ? 'You' : `@${b.challenger_username}`}
                        </Text>
                        <Image
                          source={getPersonality(b.challenger_personality_id ?? '').image}
                          style={styles.battleSidePersonalityImg}
                        />
                        {b.challenger_opening_roast ? (
                          <Text style={styles.battleRoastSnippet} numberOfLines={4}>
                            "{b.challenger_opening_roast}"
                          </Text>
                        ) : null}
                        <Text style={styles.battleVoteCount}>
                          🗳️ {b.challenger_votes} ({challengerPct}%)
                        </Text>
                        {!isParticipant && !b.user_has_voted && !votingClosed && (
                          <TouchableOpacity
                            style={styles.voteBtn}
                            onPress={() => handleVote(b, b.challenger_id)}
                            disabled={voting === b.id}
                          >
                            {voting === b.id ? (
                              <ActivityIndicator color="#fff" size="small" />
                            ) : (
                              <Text style={styles.voteBtnText}>Vote</Text>
                            )}
                          </TouchableOpacity>
                        )}
                      </View>

                      <View style={styles.vsColumn}>
                        <View style={styles.vsCircle}>
                          <Text style={styles.vsText}>VS</Text>
                        </View>
                      </View>

                      <View style={[styles.battleSide, styles.battleSideRight]}>
                        <Text style={[styles.battleSideUser, styles.textRight]}>
                          {b.opponent_id === user.id ? 'You' : `@${b.opponent_username}`}
                        </Text>
                        <Image
                          source={getPersonality(b.opponent_personality_id ?? '').image}
                          style={styles.battleSidePersonalityImg}
                        />
                        {b.opponent_opening_roast ? (
                          <Text
                            style={[styles.battleRoastSnippet, styles.textRight]}
                            numberOfLines={4}
                          >
                            "{b.opponent_opening_roast}"
                          </Text>
                        ) : null}
                        <Text style={[styles.battleVoteCount, styles.textRight]}>
                          🗳️ {b.opponent_votes} ({opponentPct}%)
                        </Text>
                        {!isParticipant && !b.user_has_voted && !votingClosed && (
                          <TouchableOpacity
                            style={[styles.voteBtn, styles.voteBtnRight]}
                            onPress={() => handleVote(b, b.opponent_id)}
                            disabled={voting === b.id}
                          >
                            {voting === b.id ? (
                              <ActivityIndicator color="#fff" size="small" />
                            ) : (
                              <Text style={styles.voteBtnText}>Vote</Text>
                            )}
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>

                    {/* Voted indicator */}
                    {b.user_has_voted && (
                      <View style={styles.votedBadge}>
                        <Text style={styles.votedBadgeText}>✓ You voted</Text>
                      </View>
                    )}
                    {isParticipant && (
                      <View style={styles.participantBadge}>
                        <Text style={styles.participantBadgeText}>You're in this battle</Text>
                      </View>
                    )}
                  </View>
                );
              })}
          </>
        )}

        {/* ─── Completed battles ──────────────────────────────────────────── */}
        {battles.some((b) => b.status === 'completed') && (
          <>
            <Text style={styles.sectionTitle}>🏁 Completed</Text>
            {battles
              .filter((b) => b.status === 'completed')
              .map((b) => {
                const totalVotes = b.challenger_votes + b.opponent_votes;
                const challengerPct =
                  totalVotes > 0 ? Math.round((b.challenger_votes / totalVotes) * 100) : 0;
                return (
                  <View key={b.id} style={[styles.battleCard, styles.battleCardCompleted]}>
                    <View style={styles.battleHeader}>
                      <Text style={styles.battleStatusCompleted}>🏁 Completed</Text>
                      <Text style={styles.battleDate}>
                        {b.completed_at
                          ? new Date(b.completed_at).toLocaleDateString()
                          : new Date(b.created_at).toLocaleDateString()}
                      </Text>
                    </View>
                    <View style={styles.battleRoastRow}>
                      <View style={styles.battleSide}>
                        <Text style={styles.battleSideUser}>
                          {b.challenger_id === user.id ? 'You' : `@${b.challenger_username}`}
                        </Text>
                        <Text style={styles.battleVoteCount}>
                          🗳️ {b.challenger_votes} ({challengerPct}%)
                        </Text>
                      </View>
                      <View style={styles.vsColumn}>
                        <View style={styles.vsCircle}>
                          <Text style={styles.vsText}>VS</Text>
                        </View>
                      </View>
                      <View style={[styles.battleSide, styles.battleSideRight]}>
                        <Text style={[styles.battleSideUser, styles.textRight]}>
                          {b.opponent_id === user.id ? 'You' : `@${b.opponent_username}`}
                        </Text>
                        <Text style={[styles.battleVoteCount, styles.textRight]}>
                          🗳️ {b.opponent_votes} ({100 - challengerPct}%)
                        </Text>
                      </View>
                    </View>
                    {b.winner_id ? (
                      <View style={styles.winnerBadge}>
                        <Text style={styles.winnerText}>
                          🏆 Winner:{' '}
                          {b.winner_id === user.id
                            ? '🎉 You!'
                            : b.winner_id === b.challenger_id
                            ? `@${b.challenger_username}`
                            : `@${b.opponent_username}`}
                        </Text>
                        {b.winner_id === user.id && (
                          <TouchableOpacity
                            style={styles.battleShareBtn}
                            onPress={async () => {
                              const caption =
                                `🏆 I just won a Roast Battle on Roast Me AI! ` +
                                `${b.challenger_votes + b.opponent_votes} votes and I took the crown. ` +
                                `Think you can beat me? 🔥\n${getAppLink()}`;
                              await shareRoastText(caption);
                            }}
                          >
                            <Text style={styles.battleShareBtnText}>📤 Share Win</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    ) : (
                      <View style={styles.tieBadge}>
                        <Text style={styles.tieBadgeText}>🤝 It's a tie!</Text>
                      </View>
                    )}
                  </View>
                );
              })}
          </>
        )}

        {/* ─── Empty state ────────────────────────────────────────────────── */}
        {!loading && battles.length === 0 && (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              No battles yet. Tap "+ New" above and challenge someone. Settle it like roasters.
            </Text>
          </View>
        )}

        {loading && battles.length === 0 && (
          <ActivityIndicator color="#FF6B2B" style={styles.loader} />
        )}
      </ScrollView>

      {/* ─── Accept battle modal ──────────────────────────────────────────── */}
      <Modal
        visible={!!acceptBattleId}
        animationType="slide"
        transparent
        onRequestClose={() => setAcceptBattleId(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>⚔️ Accept the Battle</Text>
            <Text style={styles.modalSubtitle}>
              Write your counter-roast. Voting opens for 24 hours once you accept.
            </Text>

            <Text style={styles.formLabel}>Your Personality</Text>
            <View style={styles.personalityRow}>
              {ROAST_PERSONALITIES.map((p) => (
                <TouchableOpacity
                  key={p.id}
                  style={[
                    styles.personalityChip,
                    acceptPersonalityId === p.id && styles.personalityChipActive,
                  ]}
                  onPress={() => setAcceptPersonalityId(p.id)}
                  accessibilityRole="button"
                  accessibilityLabel={p.name}
                  accessibilityState={{ selected: acceptPersonalityId === p.id }}
                >
                  <Image
                    source={p.image}
                    style={styles.personalityChipImg}
                    resizeMode="cover"
                  />
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.selectedPersonalityName}>
              {getPersonality(acceptPersonalityId).name}
            </Text>

            <Text style={styles.formLabel}>Your Counter-Roast</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Hit back harder... (10+ characters)"
              placeholderTextColor="#9CA3AF"
              value={acceptRoast}
              onChangeText={setAcceptRoast}
              multiline
              maxLength={300}
              textAlignVertical="top"
              autoFocus
            />
            <Text style={styles.charCount}>{acceptRoast.length}/300</Text>

            <View style={styles.modalBtns}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setAcceptBattleId(null)}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.acceptBtnLarge, accepting && styles.sendBtnDisabled]}
                onPress={handleAcceptBattle}
                disabled={accepting}
              >
                {accepting ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.acceptBtnLargeText}>⚔️ Accept &amp; Fight!</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 20, paddingBottom: 60 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  title: { fontSize: 26, fontWeight: '800', color: '#FFFFFF' },
  newBattleBtn: {
    backgroundColor: '#FF6B2B',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 14,
  },
  newBattleBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  creditRow: { marginBottom: 16 },
  creditText: { color: '#FF6B2B', fontSize: 15, fontWeight: '700' },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
    marginTop: 20,
    marginBottom: 10,
  },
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

  // Battle cards
  battleCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  battleCardPending: { borderColor: '#8B5CF6' },
  battleCardCompleted: { opacity: 0.85 },
  battleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  battleStatus: { color: '#FF6B2B', fontSize: 13, fontWeight: '700' },
  battleStatusCompleted: { color: '#6B7280', fontSize: 13, fontWeight: '700' },
  battleDate: { color: '#6B7280', fontSize: 11 },
  challengerLabel: {
    color: '#C4B5FD',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },
  openingRoastBox: {
    backgroundColor: '#0F0F0F',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#8B5CF6',
  },
  openingRoastPersonalityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  openingRoastPersonality: {
    color: '#9CA3AF',
    fontSize: 11,
    marginBottom: 4,
    fontWeight: '600',
  },
  openingRoastText: {
    color: '#D1D5DB',
    fontSize: 14,
    lineHeight: 20,
    fontStyle: 'italic',
  },
  battleActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  acceptBtn: {
    flex: 1,
    backgroundColor: '#FF6B2B',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  acceptBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  declineBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3D3D3D',
    alignItems: 'center',
  },
  declineBtnText: { color: '#9CA3AF', fontWeight: '600', fontSize: 14 },

  // VS layout
  battleRoastRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  battleSide: { flex: 1 },
  battleSideRight: { alignItems: 'flex-end' },
  battleSideUser: { color: '#FFFFFF', fontSize: 13, fontWeight: '700', marginBottom: 4 },
  battleSidePersonalityImg: { width: 36, height: 36, borderRadius: 18, marginBottom: 4 },
  battleRoastSnippet: {
    color: '#D1D5DB',
    fontSize: 12,
    lineHeight: 18,
    fontStyle: 'italic',
    marginBottom: 6,
  },
  battleVoteCount: { color: '#FF6B2B', fontSize: 13, fontWeight: '700' },
  vsColumn: { alignItems: 'center', justifyContent: 'center', paddingTop: 4 },
  vsCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#2A1A0E',
    borderWidth: 2,
    borderColor: '#FF6B2B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vsText: { color: '#FF6B2B', fontSize: 12, fontWeight: '900' },
  textRight: { textAlign: 'right' },

  // Vote buttons
  voteBtn: {
    marginTop: 8,
    backgroundColor: '#8B5CF6',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  voteBtnRight: { alignSelf: 'flex-end' },
  voteBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  votedBadge: {
    marginTop: 10,
    backgroundColor: '#1A2A1A',
    borderRadius: 6,
    paddingVertical: 5,
    alignItems: 'center',
  },
  votedBadgeText: { color: '#4ADE80', fontSize: 12, fontWeight: '600' },
  participantBadge: {
    marginTop: 10,
    backgroundColor: '#1A1A2A',
    borderRadius: 6,
    paddingVertical: 5,
    alignItems: 'center',
  },
  participantBadgeText: { color: '#8B9CF6', fontSize: 12, fontWeight: '600' },

  // Winner / tie
  winnerBadge: {
    marginTop: 12,
    backgroundColor: '#2A1A0E',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FF6B2B',
  },
  winnerText: { color: '#FF6B2B', fontWeight: '700', fontSize: 14 },
  battleShareBtn: {
    marginTop: 8,
    backgroundColor: '#FF6B2B',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 14,
    alignSelf: 'center',
  },
  battleShareBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  tieBadge: {
    marginTop: 12,
    backgroundColor: '#1A1A2A',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  tieBadgeText: { color: '#8B9CF6', fontSize: 14, fontWeight: '600' },

  // Create form
  formCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#FF6B2B',
    marginBottom: 20,
  },
  formTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800', marginBottom: 4 },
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
  charCount: { color: '#6B7280', fontSize: 11, textAlign: 'right', marginTop: 4 },
  personalityRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 4 },
  personalityChip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: '#2D2D2D',
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  personalityChipActive: { borderColor: '#FF6B2B' },
  personalityChipImg: { width: 44, height: 44, borderRadius: 22 },
  battlePersonalityThumb: { width: 20, height: 20, borderRadius: 10 },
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

  // Paywall / guest
  upgradeWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  upgradeEmoji: { fontSize: 56, marginBottom: 16 },
  upgradeTitle: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', marginBottom: 10 },
  upgradeDesc: {
    color: '#9CA3AF',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 24,
  },
  upgradeFeatures: { alignSelf: 'stretch', marginBottom: 28, gap: 8 },
  upgradeFeature: { color: '#D1D5DB', fontSize: 14, paddingLeft: 8 },
  upgradeBtn: {
    backgroundColor: '#8B5CF6',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 32,
  },
  upgradeBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },

  // Accept modal
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  modalSheet: {
    backgroundColor: '#1A1A1A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    paddingBottom: 40,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 6,
  },
  modalSubtitle: {
    color: '#9CA3AF',
    fontSize: 13,
    marginBottom: 4,
    lineHeight: 18,
  },
  modalBtns: { flexDirection: 'row', gap: 12, marginTop: 16 },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: '#2D2D2D',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalCancelBtnText: { color: '#9CA3AF', fontWeight: '700', fontSize: 15 },
  acceptBtnLarge: {
    flex: 2,
    backgroundColor: '#FF6B2B',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  acceptBtnLargeText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
