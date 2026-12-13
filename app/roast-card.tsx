import { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  Modal,
  TextInput,
  Alert,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { getPersonality } from '@/hooks/useRoast';
import ShareSheet, { type CardFormat } from '@/components/ShareSheet';
import type { Roast } from '@/lib/types';

export default function RoastCardScreen() {
  const { roastId } = useLocalSearchParams<{ roastId: string }>();
  const router = useRouter();
  const { user, profile } = useAuth();
  const [roast, setRoast] = useState<Roast | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [format, setFormat] = useState<CardFormat>('square');
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const cardRef = useRef<View>(null);

  useEffect(() => {
    loadRoast();
  }, [roastId]);

  const loadRoast = async () => {
    if (!roastId) {
      setError('No roast ID provided.');
      setLoading(false);
      return;
    }
    try {
      const { data, error: err } = await supabase
        .from('roasts')
        .select('*')
        .eq('id', roastId)
        .single();
      if (err) throw err;
      setRoast(data as Roast);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load roast.');
    } finally {
      setLoading(false);
    }
  };

  const handleReport = async () => {
    if (reportReason.trim().length < 10) {
      Alert.alert('Too Short', 'Please describe the issue in at least 10 characters.');
      return;
    }
    setReporting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user?.id;
      if (!userId) throw new Error('Not authenticated');
      const { error: insertErr } = await supabase.from('reports').insert({
        reporter_id: userId,
        roast_id: roast?.id ?? null,
        reported_user_id: roast?.user_id ?? null,
        reason: reportReason.trim(),
        status: 'pending',
      });
      if (insertErr) throw insertErr;
      setShowReport(false);
      setReportReason('');
      Alert.alert('Report Submitted', 'Thank you. Our team will review this content within 24 hours.');
    } catch {
      Alert.alert('Error', 'Failed to submit report. Please try again.');
    } finally {
      setReporting(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <ActivityIndicator color="#FF6B2B" size="large" />
        </View>
      </SafeAreaView>
    );
  }

  if (error || !roast) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <Text style={styles.errorEmoji}>😢</Text>
          <Text style={styles.errorText}>{error ?? 'Roast not found.'}</Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const personality = getPersonality(roast.personality_id);
  const roastText = roast.selected_roast ?? roast.roasts?.[0] ?? '';
  const displayName =
    profile?.display_name ?? profile?.username ?? user?.email?.split('@')[0] ?? 'Anonymous';

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>

        {/* ── Roast Card ─────────────────────────────────────────────────────── */}
        <View
          ref={cardRef}
          collapsable={false}
          style={[
            styles.cardOuter,
            format === 'portrait' ? styles.cardOuterPortrait : styles.cardOuterSquare,
          ]}
        >
          <View style={styles.card}>
            {/* Corner flames */}
            <Text style={styles.flameTopLeft}>🔥</Text>
            <Text style={styles.flameTopRight}>🔥</Text>

            {/* Brand */}
            <Text style={styles.cardBrand}>ROAST ME AI</Text>
            <View style={styles.cardDivider} />

            {/* Persona */}
            <View style={styles.personalityRow}>
              <Image
                source={personality.image}
                style={styles.personalityPortrait}
                resizeMode="cover"
              />
              <View>
                <Text style={styles.personalityLabel}>Roasted by</Text>
                <Text style={styles.personalityName}>{personality.name}</Text>
              </View>
            </View>

            {/* Roast text — main attraction */}
            <View style={styles.roastTextWrap}>
              <Text style={styles.quoteMark}>❝</Text>
              <Text
                style={[
                  styles.roastText,
                  roastText.length > 180 && styles.roastTextSmall,
                ]}
              >
                {roastText}
              </Text>
              <Text style={styles.quoteMarkEnd}>❞</Text>
            </View>

            <View style={styles.cardDivider} />

            {/* Victim + metadata */}
            <Text style={styles.victimName}>{displayName}</Text>
            <Text style={styles.cardDate}>
              {new Date(roast.created_at).toLocaleDateString('en-ZA', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </Text>
            <Text style={styles.cardFooter}>
              {roast.intensity >= 4 ? '🔥🔥🔥 Savage' : roast.intensity >= 3 ? '🔥🔥 Spicy' : '🔥 Mild'}{' '}
              · {roast.roast_type === 'photo' ? 'Photo Roast' : 'Text Roast'}
            </Text>

            {/* Promo footer */}
            <Text style={styles.promoText}>
              Think you can take a roast? Try Roast Me AI.
            </Text>

            {/* Corner flames */}
            <Text style={styles.flameBottomLeft}>🔥</Text>
            <Text style={styles.flameBottomRight}>🔥</Text>
          </View>
        </View>

        {/* ── Actions ────────────────────────────────────────────────────────── */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.actionBtn, styles.actionBtnPrimary]}
            onPress={() => setShowShare(true)}
          >
            <Text style={styles.actionBtnEmoji}>📤</Text>
            <Text style={[styles.actionBtnLabel, styles.actionBtnLabelPrimary]}>Share</Text>
          </TouchableOpacity>

          {user && (
            <TouchableOpacity
              style={styles.actionBtn}
              onPress={() => setShowReport(true)}
            >
              <Text style={styles.actionBtnEmoji}>🚩</Text>
              <Text style={styles.actionBtnLabel}>Report</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Other roast options */}
        {roast.roasts.length > 1 && (
          <View style={styles.alternates}>
            <Text style={styles.alternatesTitle}>Other Roasts</Text>
            {roast.roasts
              .filter((r) => r !== roastText)
              .map((r, i) => (
                <Text key={i} style={styles.alternateText}>• {r}</Text>
              ))}
          </View>
        )}
      </ScrollView>

      {/* ── Share Sheet ─────────────────────────────────────────────────────── */}
      <ShareSheet
        visible={showShare}
        onClose={() => setShowShare(false)}
        cardRef={cardRef}
        roastText={roastText}
        personalityName={personality.name}
        format={format}
        onFormatChange={setFormat}
      />

      {/* ── Report Modal ─────────────────────────────────────────────────────── */}
      <Modal
        visible={showReport}
        animationType="slide"
        transparent
        onRequestClose={() => setShowReport(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>🚩 Report Content</Text>
            <Text style={styles.modalSubtitle}>
              Describe why this content is inappropriate. We review all reports within 24 hours.
            </Text>
            <TextInput
              style={styles.reportInput}
              placeholder="e.g. This content targets a protected characteristic..."
              placeholderTextColor="#6B7280"
              value={reportReason}
              onChangeText={setReportReason}
              multiline
              maxLength={500}
              textAlignVertical="top"
              autoFocus
            />
            <Text style={styles.charCount}>{reportReason.length}/500</Text>
            <View style={styles.modalBtns}>
              <TouchableOpacity
                style={styles.cancelBtnModal}
                onPress={() => { setShowReport(false); setReportReason(''); }}
              >
                <Text style={styles.cancelBtnModalText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.reportBtn, reporting && styles.btnDisabled]}
                onPress={handleReport}
                disabled={reporting}
              >
                {reporting
                  ? <ActivityIndicator color="#FFFFFF" size="small" />
                  : <Text style={styles.reportBtnText}>Submit</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 20, paddingBottom: 60 },
  centerWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  errorEmoji: { fontSize: 48, marginBottom: 12 },
  errorText: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', marginBottom: 20 },
  backBtn: { backgroundColor: '#FF6B2B', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 28 },
  backBtnText: { color: '#FFFFFF', fontWeight: '700' },

  // Card outer — drives the aspect ratio for capture
  cardOuter: { backgroundColor: '#0F0F0F' },
  cardOuterSquare: { aspectRatio: 1 },
  cardOuterPortrait: { aspectRatio: 9 / 16, minHeight: 400 },

  card: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 22,
    padding: 24,
    borderWidth: 2,
    borderColor: '#FF6B2B',
    position: 'relative',
    shadowColor: '#FF6B2B',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 24,
    elevation: 12,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  flameTopLeft:    { position: 'absolute', top: 10, left: 12, fontSize: 18, opacity: 0.7 },
  flameTopRight:   { position: 'absolute', top: 10, right: 12, fontSize: 18, opacity: 0.7 },
  flameBottomLeft: { position: 'absolute', bottom: 10, left: 12, fontSize: 18, opacity: 0.7 },
  flameBottomRight:{ position: 'absolute', bottom: 10, right: 12, fontSize: 18, opacity: 0.7 },

  cardBrand: {
    color: '#FF6B2B',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 4,
    textAlign: 'center',
  },
  cardDivider: {
    height: 1,
    backgroundColor: 'rgba(139,92,246,0.4)',
    marginVertical: 12,
  },
  personalityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    justifyContent: 'center',
    marginBottom: 4,
  },
  personalityPortrait: { width: 48, height: 48, borderRadius: 24 },
  personalityLabel: { color: '#9CA3AF', fontSize: 10 },
  personalityName: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },

  roastTextWrap: { marginVertical: 12 },
  quoteMark:    { color: '#8B5CF6', fontSize: 28, opacity: 0.6 },
  quoteMarkEnd: { color: '#8B5CF6', fontSize: 28, opacity: 0.6, textAlign: 'right' },
  roastText: {
    color: '#FFFFFF',
    fontSize: 18,
    lineHeight: 28,
    textAlign: 'center',
    fontWeight: '600',
    paddingHorizontal: 4,
  },
  roastTextSmall: {
    fontSize: 14,
    lineHeight: 22,
  },

  victimName: { color: '#FF6B2B', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  cardDate:   { color: '#9CA3AF', fontSize: 11, textAlign: 'center', marginTop: 2 },
  cardFooter: { color: '#6B7280', fontSize: 10, textAlign: 'center', marginTop: 6 },
  promoText:  {
    color: '#6B7280',
    fontSize: 9,
    textAlign: 'center',
    marginTop: 10,
    fontStyle: 'italic',
  },

  actionRow: { flexDirection: 'row', gap: 12, marginTop: 20 },
  actionBtn: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  actionBtnPrimary: {
    backgroundColor: '#FF6B2B',
    borderColor: '#FF6B2B',
  },
  actionBtnEmoji: { fontSize: 22 },
  actionBtnLabel: { color: '#FFFFFF', fontSize: 13, fontWeight: '600', marginTop: 4 },
  actionBtnLabelPrimary: { color: '#FFFFFF', fontWeight: '800' },

  alternates: {
    marginTop: 28,
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  alternatesTitle: { color: '#9CA3AF', fontSize: 13, fontWeight: '700', marginBottom: 10 },
  alternateText:   { color: '#D1D5DB', fontSize: 14, lineHeight: 22, marginBottom: 8 },

  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.65)' },
  modalSheet: {
    backgroundColor: '#1A1A1A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    paddingBottom: 48,
  },
  modalTitle:    { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginBottom: 6 },
  modalSubtitle: { color: '#9CA3AF', fontSize: 13, lineHeight: 18, marginBottom: 14 },
  reportInput: {
    backgroundColor: '#0F0F0F',
    borderRadius: 10,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#2D2D2D',
    minHeight: 100,
  },
  charCount: { color: '#6B7280', fontSize: 11, textAlign: 'right', marginTop: 4, marginBottom: 16 },
  modalBtns:         { flexDirection: 'row', gap: 10 },
  cancelBtnModal:    { flex: 1, backgroundColor: '#2D2D2D', borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  cancelBtnModalText:{ color: '#9CA3AF', fontWeight: '700', fontSize: 14 },
  reportBtn:         { flex: 2, backgroundColor: '#FF4444', borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  reportBtnText:     { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  btnDisabled:       { opacity: 0.6 },
});
