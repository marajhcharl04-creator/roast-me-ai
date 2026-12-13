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
  Switch,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import type { Report } from '@/lib/types';

// ─── Types returned by the new admin RPCs ─────────────────────────────────────
interface AdminStatsRpc {
  total_users: number;
  pro_subscriptions: number;
  dev_test_subscriptions: number;
  total_roasts: number;
  total_battles: number;
  pending_reports: number;
  revenue_estimate_usd: number;
}

interface AdminUserRpc {
  id: string;
  username: string;
  display_name: string | null;
  is_admin: boolean;
  is_banned: boolean;
  banned_reason: string | null;
  created_at: string;
  subscription_status: string;
  plan: string;
  upgrade_source: string | null;
  credits_remaining: number;
  credits_reset_at: string | null;
  roast_count: number;
  battles_won: number;
}

interface UsageSummary {
  total_credits_used: number;
  total_tokens: number;
  total_cost_estimate: number;
  roast_count: number;
  battle_count: number;
  upgrade_count: number;
}

export default function AdminDashboard() {
  const { profile } = useAuth();
  const router = useRouter();

  const [stats, setStats] = useState<AdminStatsRpc | null>(null);
  const [users, setUsers] = useState<AdminUserRpc[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [userOffset, setUserOffset] = useState(0);
  const [hasMoreUsers, setHasMoreUsers] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const PAGE = 50;

  // Guard: only admins
  useEffect(() => {
    if (profile && !profile.is_admin) {
      Alert.alert('Access Denied', 'Admin area is restricted.', [
        { text: 'OK', onPress: () => router.replace('/(tabs)') },
      ]);
    }
  }, [profile?.is_admin]);

  const loadData = useCallback(async (search = searchQuery, offset = 0) => {
    if (!profile?.is_admin) return;
    setError(null);
    try {
      // ── C1: Use secure admin RPCs — not raw table queries ─────────────────
      const [statsRes, usersRes, reportsRes, usageRes] = await Promise.all([
        supabase.rpc('get_admin_stats'),
        supabase.rpc('get_admin_users', {
          p_search: search,
          p_limit: PAGE,
          p_offset: offset,
        }),
        supabase
          .from('reports')
          .select('*')
          .eq('status', 'pending')
          .order('created_at', { ascending: false }),
        supabase.rpc('get_admin_usage_summary', { p_days: 30 }),
      ]);

      if (statsRes.error) throw statsRes.error;
      if (usersRes.error) throw usersRes.error;
      if (reportsRes.error) throw reportsRes.error;
      // usageRes is best-effort — log but don't block the whole dashboard
      if (usageRes.error) console.warn('[Admin] usage summary failed:', usageRes.error.message);

      setStats(statsRes.data as AdminStatsRpc);
      setUsage(usageRes.data as UsageSummary | null);

      const newUsers = (usersRes.data as AdminUserRpc[]) ?? [];
      if (offset === 0) {
        setUsers(newUsers);
      } else {
        setUsers((prev) => [...prev, ...newUsers]);
      }
      setHasMoreUsers(newUsers.length === PAGE);
      setUserOffset(offset + newUsers.length);
      setReports((reportsRes.data ?? []) as Report[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [profile?.is_admin, searchQuery]);

  useEffect(() => {
    loadData('', 0);
  }, [profile?.is_admin]);

  const onRefresh = () => {
    setRefreshing(true);
    setUserOffset(0);
    loadData(searchQuery, 0);
  };

  const onSearch = (q: string) => {
    setSearchQuery(q);
    setUserOffset(0);
    loadData(q, 0);
  };

  const handleBanToggle = async (u: AdminUserRpc) => {
    Alert.alert(
      `${u.is_banned ? 'Unban' : 'Ban'} @${u.username}`,
      u.is_banned
        ? 'This will re-enable the account.'
        : 'This will ban the account. The user cannot create roasts, battles, or votes.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: u.is_banned ? 'Unban' : 'Ban',
          style: u.is_banned ? 'default' : 'destructive',
          onPress: async () => {
            try {
              // This call is guarded by the trigger from migration 006:
              // only admins can flip is_banned.
              const { error } = await supabase
                .from('profiles')
                .update({ is_banned: !u.is_banned })
                .eq('id', u.id);
              if (error) throw error;
              setUsers((prev) =>
                prev.map((x) => x.id === u.id ? { ...x, is_banned: !u.is_banned } : x)
              );
            } catch (err) {
              Alert.alert('Error', err instanceof Error ? err.message : 'Failed to update ban status.');
            }
          },
        },
      ]
    );
  };

  const handleUpdateReport = async (reportId: string, newStatus: 'reviewed' | 'dismissed') => {
    try {
      const { error } = await supabase
        .from('reports')
        .update({ status: newStatus })
        .eq('id', reportId);
      if (error) throw error;
      setReports((prev) => prev.filter((r) => r.id !== reportId));
    } catch (err) {
      Alert.alert('Error', 'Failed to update report.');
    }
  };

  if (!profile?.is_admin) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <Text style={styles.deniedText}>🛡️ Admin access only</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <ActivityIndicator color="#FF6B2B" size="large" />
          <Text style={styles.loadingText}>Loading admin data…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FF6B2B" />
        }
      >
        <Text style={styles.title}>🛡️ Admin Dashboard</Text>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* ── Stats grid ─────────────────────────────────────────────────── */}
        {stats && (
          <>
            <View style={styles.statsGrid}>
              <StatCard label="Total Users"   value={stats.total_users}           emoji="👤" />
              <StatCard label="Paid Pro"       value={stats.pro_subscriptions}     emoji="✨" />
              <StatCard label="Total Roasts"  value={stats.total_roasts}          emoji="🔥" />
              <StatCard label="Revenue Est."  value={`$${(stats.revenue_estimate_usd ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} emoji="💰" />
            </View>
            {stats.dev_test_subscriptions > 0 && (
              <View style={styles.devTestBanner}>
                <Text style={styles.devTestText}>
                  ⚠️ {stats.dev_test_subscriptions} dev-test subscription{stats.dev_test_subscriptions > 1 ? 's' : ''} active —
                  not counted in revenue. Disable ALLOW_TEST_UPGRADES in production.
                </Text>
              </View>
            )}
          </>
        )}

        {/* ── AI usage (last 30 days) ─────────────────────────────────────── */}
        {usage && (
          <View style={styles.usageCard}>
            <Text style={styles.usageTitle}>📊 AI Usage (last 30 days)</Text>
            <View style={styles.usageRow}>
              <View style={styles.usageStat}>
                <Text style={styles.usageValue}>{usage.roast_count.toLocaleString()}</Text>
                <Text style={styles.usageLabel}>Roasts</Text>
              </View>
              <View style={styles.usageStat}>
                <Text style={styles.usageValue}>{(usage.total_tokens / 1000).toFixed(1)}k</Text>
                <Text style={styles.usageLabel}>Tokens</Text>
              </View>
              <View style={styles.usageStat}>
                <Text style={styles.usageValue}>${(usage.total_cost_estimate).toFixed(2)}</Text>
                <Text style={styles.usageLabel}>AI Cost</Text>
              </View>
              <View style={styles.usageStat}>
                <Text style={styles.usageValue}>{usage.total_credits_used.toLocaleString()}</Text>
                <Text style={styles.usageLabel}>Credits</Text>
              </View>
            </View>
          </View>
        )}

        {/* ── Reports ────────────────────────────────────────────────────── */}
        <Text style={styles.sectionTitle}>
          🚨 Pending Reports ({reports.length}{stats ? ` / ${stats.pending_reports}` : ''})
        </Text>
        {reports.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No pending reports</Text>
          </View>
        ) : (
          reports.map((r) => (
            <View key={r.id} style={styles.reportCard}>
              <Text style={styles.reportReason}>{r.reason}</Text>
              <Text style={styles.reportDate}>
                {new Date(r.created_at).toLocaleDateString()}
              </Text>
              <View style={styles.reportActions}>
                <TouchableOpacity
                  style={styles.dismissBtn}
                  onPress={() => handleUpdateReport(r.id, 'reviewed')}
                >
                  <Text style={styles.dismissBtnText}>✓ Reviewed</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.dismissBtn, styles.dismissBtnAlt]}
                  onPress={() => handleUpdateReport(r.id, 'dismissed')}
                >
                  <Text style={styles.dismissBtnText}>✕ Dismiss</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}

        {/* ── User management ────────────────────────────────────────────── */}
        <Text style={styles.sectionTitle}>
          👥 Users {stats ? `(${stats.total_users} total)` : ''}
        </Text>
        <TextInput
          style={styles.searchInput}
          placeholder="Search by username…"
          placeholderTextColor="#9CA3AF"
          value={searchQuery}
          onChangeText={onSearch}
          autoCapitalize="none"
          autoCorrect={false}
        />

        {users.map((u) => (
          <View key={u.id} style={styles.userCard}>
            <View style={styles.userInfo}>
              <View style={styles.userNameRow}>
                <Text style={styles.userUsername}>@{u.username}</Text>
                {u.is_admin  && <View style={[styles.badge, styles.badgeAdmin]}><Text style={styles.badgeText}>ADMIN</Text></View>}
                {u.is_banned && <View style={[styles.badge, styles.badgeBanned]}><Text style={styles.badgeText}>BANNED</Text></View>}
              </View>
              <View style={styles.userMeta}>
                <Text style={[
                  styles.userSubBadge,
                  u.subscription_status === 'pro' && styles.userSubBadgePro,
                ]}>
                  {u.subscription_status.toUpperCase()}
                  {u.upgrade_source === 'dev_test' ? ' (TEST)' : ''}
                </Text>
                <Text style={styles.userStats}>
                  🔥 {u.credits_remaining} · 💬 {u.roast_count} · ⚔️ {u.battles_won}W
                </Text>
              </View>
            </View>
            <Switch
              value={u.is_banned}
              onValueChange={() => handleBanToggle(u)}
              thumbColor={u.is_banned ? '#FF4444' : '#9CA3AF'}
              trackColor={{ false: '#3D3D3D', true: '#7A1A1A' }}
            />
          </View>
        ))}

        {hasMoreUsers && (
          <TouchableOpacity
            style={styles.loadMoreBtn}
            onPress={() => loadData(searchQuery, userOffset)}
          >
            <Text style={styles.loadMoreText}>Load more users…</Text>
          </TouchableOpacity>
        )}

        {users.length === 0 && searchQuery.length > 0 && (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No users match "{searchQuery}"</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StatCard({ label, value, emoji }: { label: string; value: number | string; emoji: string }) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statEmoji}>{emoji}</Text>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 20, paddingBottom: 60 },
  centerWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  loadingText: { color: '#9CA3AF', marginTop: 12 },
  deniedText: { color: '#FF4444', fontSize: 18, fontWeight: '700' },
  title: { fontSize: 24, fontWeight: '800', color: '#FFFFFF', marginBottom: 20 },
  errorBox: {
    backgroundColor: '#3A1515', borderRadius: 10, padding: 12, marginBottom: 16,
    borderLeftWidth: 3, borderLeftColor: '#FF4444',
  },
  errorText: { color: '#FF8888', fontSize: 13 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  statCard: {
    flex: 1, minWidth: '45%', backgroundColor: '#1A1A1A', borderRadius: 14,
    padding: 18, alignItems: 'center', borderWidth: 1, borderColor: '#2D2D2D',
  },
  statEmoji: { fontSize: 24, marginBottom: 8 },
  statValue: { fontSize: 24, fontWeight: '800', color: '#FFFFFF' },
  statLabel: { color: '#9CA3AF', fontSize: 12, marginTop: 4 },
  devTestBanner: {
    backgroundColor: '#2A1A0E', borderRadius: 8, padding: 10, marginBottom: 16,
    borderLeftWidth: 3, borderLeftColor: '#FF6B2B',
  },
  devTestText: { color: '#FF9A6B', fontSize: 12 },
  usageCard: {
    backgroundColor: '#1A1A1A', borderRadius: 14, padding: 16, marginBottom: 20,
    borderWidth: 1, borderColor: '#2D2D2D',
  },
  usageTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', marginBottom: 12 },
  usageRow: { flexDirection: 'row' },
  usageStat: { flex: 1, alignItems: 'center' },
  usageValue: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  usageLabel: { color: '#9CA3AF', fontSize: 11, marginTop: 2 },
  sectionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 12, marginTop: 8 },
  emptyCard: { backgroundColor: '#1A1A1A', borderRadius: 10, padding: 16, alignItems: 'center', marginBottom: 12 },
  emptyText: { color: '#9CA3AF', fontSize: 13 },
  reportCard: {
    backgroundColor: '#1A1A1A', borderRadius: 10, padding: 14, marginBottom: 10,
    borderLeftWidth: 3, borderLeftColor: '#FF4444', gap: 6,
  },
  reportReason: { color: '#FFFFFF', fontSize: 14 },
  reportDate: { color: '#9CA3AF', fontSize: 11 },
  reportActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  dismissBtn: { flex: 1, backgroundColor: '#2D2D2D', borderRadius: 6, paddingVertical: 7, alignItems: 'center' },
  dismissBtnAlt: { backgroundColor: '#1A1A2A' },
  dismissBtnText: { color: '#9CA3AF', fontSize: 12, fontWeight: '600' },
  searchInput: {
    backgroundColor: '#1A1A1A', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11,
    color: '#FFFFFF', fontSize: 14, borderWidth: 1, borderColor: '#2D2D2D', marginBottom: 12,
  },
  userCard: {
    backgroundColor: '#1A1A1A', borderRadius: 12, padding: 14, marginBottom: 8,
    borderWidth: 1, borderColor: '#2D2D2D', flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  userInfo: { flex: 1, gap: 4 },
  userNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  badgeAdmin:  { backgroundColor: '#3B1F8C' },
  badgeBanned: { backgroundColor: '#7A1A1A' },
  badgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },
  userUsername: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  userMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  userSubBadge: {
    backgroundColor: '#2D2D2D', color: '#9CA3AF', fontSize: 10, fontWeight: '800',
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4,
  },
  userSubBadgePro: { backgroundColor: '#3B1F8C', color: '#C4B5FD' },
  userStats: { color: '#6B7280', fontSize: 11 },
  loadMoreBtn: {
    backgroundColor: '#1A1A1A', borderRadius: 10, paddingVertical: 12, alignItems: 'center',
    marginTop: 8, borderWidth: 1, borderColor: '#2D2D2D',
  },
  loadMoreText: { color: '#9CA3AF', fontSize: 13, fontWeight: '600' },
});
