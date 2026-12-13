/**
 * ShareSheet — Bottom-sheet sharing UI for Roast Me AI
 *
 * Usage:
 *   <ShareSheet
 *     visible={showShare}
 *     onClose={() => setShowShare(false)}
 *     cardRef={cardRef}         // ref on the View to capture
 *     roastText={roastText}
 *     personalityName={personality.name}
 *     onFormatChange={setFormat} // 'square' | 'portrait'
 *     format={format}
 *   />
 *
 * The parent controls the card dimensions by switching between square/portrait
 * styles on the ref'd View. This component handles all share actions.
 */

import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  Alert,
  TextInput,
  ScrollView,
  Platform,
} from 'react-native';
import { captureRef } from 'react-native-view-shot';
import {
  generateCaption,
  shareRoastImage,
  shareRoastText,
  copyRoastText,
  saveRoastImage,
} from '@/lib/sharing';

export type CardFormat = 'square' | 'portrait';

interface ShareSheetProps {
  visible: boolean;
  onClose: () => void;
  /** ref on the card View to capture */
  cardRef: React.RefObject<View | null>;
  roastText: string;
  personalityName: string;
  format: CardFormat;
  onFormatChange: (f: CardFormat) => void;
}

export default function ShareSheet({
  visible,
  onClose,
  cardRef,
  roastText,
  personalityName,
  format,
  onFormatChange,
}: ShareSheetProps) {
  const [caption, setCaption] = useState('');
  const [captionReady, setCaptionReady] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [captionEditing, setCaptionEditing] = useState(false);

  // Generate caption lazily when sheet opens
  const handleOpen = () => {
    if (!captionReady) {
      setCaption(generateCaption(personalityName, roastText));
      setCaptionReady(true);
    }
  };

  const captureCard = async (): Promise<string | null> => {
    if (!cardRef.current) return null;
    try {
      // Small delay to let any layout update settle after format change
      await new Promise(r => setTimeout(r, 80));
      const uri = await captureRef(cardRef, {
        format: 'png',
        quality: 1,
        // Request a consistent pixel density
        result: 'tmpfile',
      });
      return uri;
    } catch (e) {
      console.warn('[ShareSheet] captureRef failed:', e);
      return null;
    }
  };

  const handleShare = async () => {
    setSharing(true);
    try {
      const uri = await captureCard();
      if (uri) {
        await shareRoastImage(uri, caption);
      } else {
        // Fallback: text only
        await shareRoastText(caption);
      }
    } catch (e) {
      // User cancelled — not an error
      if (!(e instanceof Error) || !e.message?.toLowerCase().includes('cancel')) {
        Alert.alert('Share Failed', 'Could not share the roast card. Try copying the text instead.');
      }
    } finally {
      setSharing(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const uri = await captureCard();
      if (!uri) {
        Alert.alert('Error', 'Could not generate the roast card image.');
        return;
      }
      const result = await saveRoastImage(uri);
      if (result.ok) {
        Alert.alert(
          '✅ Saved',
          Platform.OS === 'web'
            ? 'Roast card downloaded.'
            : 'Roast card saved to your photo library.'
        );
      } else if (result.reason === 'permission_denied') {
        Alert.alert(
          'Permission Required',
          'Allow Roast Me AI to access your photo library to save the roast card.',
        );
      } else {
        Alert.alert('Error', result.message ?? 'Could not save the image.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCopyText = async () => {
    await copyRoastText(roastText);
    setCopied(true);
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  };

  const handleShareTextOnly = async () => {
    setSharing(true);
    try {
      await shareRoastText(caption);
    } finally {
      setSharing(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      onShow={handleOpen}
    >
      <TouchableOpacity
        style={styles.backdrop}
        activeOpacity={1}
        onPress={onClose}
      />
      <View style={styles.sheet}>
        <View style={styles.handle} />
        <Text style={styles.title}>Share Roast Card</Text>

        {/* Format selector */}
        <View style={styles.formatRow}>
          <TouchableOpacity
            style={[styles.formatBtn, format === 'square' && styles.formatBtnActive]}
            onPress={() => onFormatChange('square')}
          >
            <Text style={styles.formatIcon}>⬛</Text>
            <Text style={[styles.formatLabel, format === 'square' && styles.formatLabelActive]}>
              Square
            </Text>
            <Text style={styles.formatSub}>Feed post</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.formatBtn, format === 'portrait' && styles.formatBtnActive]}
            onPress={() => onFormatChange('portrait')}
          >
            <Text style={styles.formatIcon}>📱</Text>
            <Text style={[styles.formatLabel, format === 'portrait' && styles.formatLabelActive]}>
              Portrait
            </Text>
            <Text style={styles.formatSub}>Stories / Status</Text>
          </TouchableOpacity>
        </View>

        {/* Caption */}
        {captionReady && (
          <View style={styles.captionWrap}>
            <View style={styles.captionHeader}>
              <Text style={styles.captionLabel}>Caption</Text>
              <TouchableOpacity onPress={() => setCaptionEditing(!captionEditing)}>
                <Text style={styles.captionEditBtn}>
                  {captionEditing ? 'Done' : 'Edit'}
                </Text>
              </TouchableOpacity>
            </View>
            {captionEditing ? (
              <TextInput
                style={styles.captionInput}
                value={caption}
                onChangeText={setCaption}
                multiline
                maxLength={500}
                placeholderTextColor="#6B7280"
                textAlignVertical="top"
              />
            ) : (
              <Text style={styles.captionPreview} numberOfLines={3}>
                {caption}
              </Text>
            )}
          </View>
        )}

        {/* Primary actions */}
        <TouchableOpacity
          style={[styles.primaryBtn, sharing && styles.btnDisabled]}
          onPress={handleShare}
          disabled={sharing}
        >
          {sharing ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.primaryBtnText}>📤 Share Card + Caption</Text>
          )}
        </TouchableOpacity>

        {/* Secondary actions */}
        <View style={styles.secondaryRow}>
          <TouchableOpacity
            style={[styles.secondaryBtn, saving && styles.btnDisabled]}
            onPress={handleSave}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator color="#FF6B2B" size="small" />
            ) : (
              <>
                <Text style={styles.secondaryIcon}>💾</Text>
                <Text style={styles.secondaryLabel}>
                  {Platform.OS === 'web' ? 'Download' : 'Save Image'}
                </Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.secondaryBtn} onPress={handleCopyText}>
            <Text style={styles.secondaryIcon}>{copied ? '✅' : '📋'}</Text>
            <Text style={styles.secondaryLabel}>{copied ? 'Copied!' : 'Copy Text'}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.secondaryBtn, sharing && styles.btnDisabled]}
            onPress={handleShareTextOnly}
            disabled={sharing}
          >
            <Text style={styles.secondaryIcon}>✍️</Text>
            <Text style={styles.secondaryLabel}>Text Only</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.note}>
          {Platform.OS === 'web'
            ? 'Web Share API used where available. Some browsers may download the image instead.'
            : 'Use your device\'s share sheet to send to WhatsApp, Instagram, TikTok and more.'}
        </Text>

        <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
          <Text style={styles.cancelBtnText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    backgroundColor: '#1A1A1A',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 40,
    gap: 14,
  },
  handle: {
    width: 40,
    height: 4,
    backgroundColor: '#3D3D3D',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 4,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  formatRow: {
    flexDirection: 'row',
    gap: 10,
  },
  formatBtn: {
    flex: 1,
    backgroundColor: '#252525',
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#3D3D3D',
  },
  formatBtnActive: {
    borderColor: '#FF6B2B',
    backgroundColor: '#2A1A0E',
  },
  formatIcon: { fontSize: 22, marginBottom: 4 },
  formatLabel: {
    color: '#9CA3AF',
    fontSize: 14,
    fontWeight: '700',
  },
  formatLabelActive: { color: '#FF6B2B' },
  formatSub: { color: '#6B7280', fontSize: 11, marginTop: 2 },
  captionWrap: {
    backgroundColor: '#252525',
    borderRadius: 12,
    padding: 12,
  },
  captionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  captionLabel: { color: '#9CA3AF', fontSize: 12, fontWeight: '700' },
  captionEditBtn: { color: '#FF6B2B', fontSize: 13, fontWeight: '700' },
  captionPreview: { color: '#D1D5DB', fontSize: 13, lineHeight: 18 },
  captionInput: {
    color: '#FFFFFF',
    fontSize: 13,
    lineHeight: 18,
    minHeight: 80,
    backgroundColor: '#1A1A1A',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#3D3D3D',
  },
  primaryBtn: {
    backgroundColor: '#FF6B2B',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#252525',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: '#3D3D3D',
  },
  secondaryIcon: { fontSize: 20 },
  secondaryLabel: { color: '#9CA3AF', fontSize: 11, fontWeight: '600', textAlign: 'center' },
  note: {
    color: '#6B7280',
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
  },
  cancelBtn: {
    backgroundColor: '#252525',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  cancelBtnText: { color: '#9CA3AF', fontWeight: '700', fontSize: 14 },
  btnDisabled: { opacity: 0.55 },
});
