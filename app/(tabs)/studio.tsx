import { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Alert,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { optimiseImage } from '@/lib/imageOptimiser';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { useRoast } from '@/hooks/useRoast';
import { supabase } from '@/lib/supabase';
import { ROAST_PERSONALITIES, ROAST_COSTS } from '@/lib/constants';
import { shareRoastText, generateCaption } from '@/lib/sharing';
import CreditBadge from '@/components/CreditBadge';
import PersonalityCard from '@/components/PersonalityCard';
import UpgradeBanner from '@/components/UpgradeBanner';
import type { RoastPersonality } from '@/lib/types';

type UploadMode = 'photo' | 'text';

export default function StudioScreen() {
  const { user } = useAuth();
  const { isPro, credits, canAfford, refreshCredits } = useSubscription();
  const { generateRoast, selectRoast, roasts, generating } = useRoast();
  const router = useRouter();

  const [mode, setMode] = useState<UploadMode>('text');
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [selectedPersonality, setSelectedPersonality] = useState<RoastPersonality>(ROAST_PERSONALITIES[0]);
  const [intensity, setIntensity] = useState(3);
  const [generatedRoasts, setGeneratedRoasts] = useState<string[]>([]);
  const [currentRoastId, setCurrentRoastId] = useState<string | null>(null);
  const [selectedRoast, setSelectedRoast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [processing, setProcessing] = useState(false);
  // True after an image_policy_refusal — switches the text section into the
  // "describe your look instead" fallback presentation.
  const [selfieFallback, setSelfieFallback] = useState(false);

  const isGuest = !user;

  const pickImage = useCallback(async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Needed', 'Please allow photo library access to upload images.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 1,
      exif: false,
    });
    if (!result.canceled && result.assets[0]) {
      await processPickedImage(result.assets[0]);
    }
  }, []);

  const takePhoto = useCallback(async () => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Needed', 'Please allow camera access to take photos.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      allowsEditing: false,
      quality: 1,
      exif: false,
    });
    if (!result.canceled && result.assets[0]) {
      await processPickedImage(result.assets[0]);
    }
  }, []);

  const processPickedImage = async (asset: ImagePicker.ImagePickerAsset) => {
    setError(null);
    setProcessing(true);
    try {
      const result = await optimiseImage(asset);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setImageUri(result.image.uri);
      setSelfieFallback(false);
    } finally {
      setProcessing(false);
    }
  };

  const handleGenerate = async () => {
    if (isGuest) {
      Alert.alert('Sign In Required', 'Create a free account to start roasting.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Up', onPress: () => router.push('/(auth)/register') },
      ]);
      return;
    }
    setError(null);
    setGeneratedRoasts([]);
    setSelectedRoast(null);
    setCurrentRoastId(null);
    setSelfieFallback(false);

    const cost = mode === 'photo' ? ROAST_COSTS.photo : ROAST_COSTS.text;

    // Client-side credit pre-check (server enforces too)
    if (!canAfford(mode)) {
      if (!isPro) {
        router.push('/paywall');
      } else {
        setError(`Not enough credits. This roast costs ${cost} credits.`);
      }
      return;
    }

    if (mode === 'photo' && !imageUri) {
      setError('Please select a photo first.');
      return;
    }
    if (mode === 'text' && !inputText.trim()) {
      setError('Please enter some text to roast.');
      return;
    }

    // For photo mode:
    // 1. Reserve an upload slot (quota check server-side) — before upload.
    // 2. Build path: <user_id>/<reservation_id>/<filename>
    // 3. Upload to that path (storage policy verifies the reservation).
    // 4. After successful generation, confirm the slot (increments the
    //    persistent monthly counter via confirm_upload_slot).
    let imagePath: string | null = null;
    let reservationId: string | null = null;
    if (mode === 'photo' && imageUri && user) {
      setUploading(true);
      try {
        // Step 1 — Reserve a slot atomically.
        // The RPC generates the reservation UUID internally and returns
        // both the UUID and the full path to upload to.
        // The path format is: <user_id>/<reservation_id>/<filename>
        // The normalised image is always JPEG thanks to ImageManipulator.
        const fileName = `${Date.now()}.jpg`;

        const { data: slotData, error: slotErr } = await supabase.rpc(
          'request_upload_slot',
          { p_filename: fileName }
        );
        if (slotErr) {
          const isQuota = slotErr.message?.includes('quota');
          throw new Error(
            isQuota
              ? 'Monthly upload limit reached. Wait until next month or upgrade to Pro.'
              : `Upload quota check failed: ${slotErr.message}`
          );
        }
        const slot = slotData as { reservation_id: string; path: string };
        reservationId = slot.reservation_id;
        imagePath = slot.path;

        // Step 2 — Upload using the path returned by the RPC.
        //
        // WHY Uint8Array, not Blob:
        // @supabase/storage-js wraps a Blob in FormData and ignores the
        // contentType option entirely (uses blob.type instead). On Android,
        // fetch(file://).blob() returns a Blob whose .type is '' or 'text/plain',
        // causing Supabase Storage to reject the upload with
        // "MIME type text/plain is not supported".
        // Uploading a Uint8Array takes the non-FormData branch where
        // headers['content-type'] = options.contentType IS applied correctly.
        //
        // Platform strategy:
        //   Native (Android/iOS): expo-file-system readAsStringAsync(base64)
        //     → atob → Uint8Array. Avoids the native-bridge Blob type problem.
        //   Web: fetch(blob:URI).arrayBuffer() → Uint8Array.
        //     The blob: URI from expo-image-manipulator on web carries the
        //     correct type, and arrayBuffer() avoids the FormData branch.
        let uploadBody: Uint8Array;
        try {
          const { Platform } = await import('react-native');
          if (Platform.OS === 'web') {
            const response = await fetch(imageUri);
            uploadBody = new Uint8Array(await response.arrayBuffer());
          } else {
            const FileSystem = await import('expo-file-system/legacy');
            const base64 = await FileSystem.readAsStringAsync(imageUri, {
              encoding: FileSystem.EncodingType.Base64,
            });
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            uploadBody = bytes;
          }
        } catch (fetchErr) {
          if (__DEV__) {
            console.error('[Studio] image file read failed:', fetchErr);
          }
          throw new Error('Could not read image file for upload.');
        }

        if (uploadBody.byteLength > 5 * 1024 * 1024) {
          throw new Error('Image is too large to upload. Please choose a different photo.');
        }

        const { error: uploadErr } = await supabase.storage
          .from('roast-images')
          .upload(imagePath, uploadBody, {
            contentType: 'image/jpeg',
            upsert: false,
          });
        if (uploadErr) throw uploadErr;
      } catch (err) {
        setUploading(false);
        setError(
          err instanceof Error
            ? err.message.startsWith('Monthly') || err.message.startsWith('Upload quota')
              ? err.message
              : `Image upload failed: ${err.message}`
            : 'Image upload failed. Please try again.'
        );
        return;
      }
      setUploading(false);
    }

    const params = {
      roast_type: mode,
      personality_id: selectedPersonality.id,
      intensity,
      ...(mode === 'text' && { input_text: inputText.trim() }),
      ...(mode === 'photo' && imagePath && { image_path: imagePath }),
    };

    const result = await generateRoast(params);
    if (result.error) {
      // Generation failed — the image was already uploaded to storage.
      // Remove it now so it does not become an orphan.
      if (imagePath) {
        supabase.storage
          .from('roast-images')
          .remove([imagePath])
          .then(({ error: storageErr }) => {
            if (storageErr) {
              console.warn(
                '[Studio] Failed to clean up uploaded image after generation error.',
                { imagePath, error: storageErr.message }
              );
            }
          });
        imagePath = null;
      }

      // P5-4: route on the structured code, not string-matching.
      // 'insufficient_credits' → paywall for free users, credit info for Pro.
      // 'image_policy_refusal' → show fallback action (describe your look).
      if (result.code === 'insufficient_credits') {
        if (!isPro) {
          router.push('/paywall');
        } else {
          setError('Not enough credits. Your Pro credits will reset on the 1st of next month.');
        }
      } else if (result.code === 'image_policy_refusal') {
        setError(result.error);
        setSelfieFallback(true);
      } else {
        setError(result.error);
      }
    } else {
      // Generation succeeded — confirm the upload slot so the persistent
      // monthly counter is incremented.
      if (reservationId) {
        supabase.rpc('confirm_upload_slot', { p_reservation_id: reservationId })
          .then(({ error: confirmErr }) => {
            if (confirmErr) {
              console.warn('[Studio] confirm_upload_slot failed:', confirmErr.message);
            }
          });
      }
      // P2-2: Refresh credit badge immediately so the displayed balance
      // reflects the server deduction without requiring a tab switch.
      if (user) refreshCredits(user.id);
      setGeneratedRoasts(result.roasts ?? []);
      setCurrentRoastId(result.roast_id ?? null);
    }
  };

  const intensityLabels = ['', 'Mild', 'Light', 'Medium', 'Spicy', '🔥 Savage'];

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        {/* Header */}
        <View style={styles.headerRow}>
          <Text style={styles.title}>Roast Studio</Text>
          <CreditBadge credits={credits} isPro={isPro} />
        </View>

        {/* Guest banner */}
        {isGuest && (
          <View style={styles.guestBanner}>
            <Text style={styles.guestBannerText}>
              🎭 Sign in to generate and save roasts
            </Text>
          </View>
        )}

        {/* Mode selector */}
        <View style={styles.modeRow}>
          <TouchableOpacity
            style={[styles.modeBtn, mode === 'photo' && styles.modeBtnActive]}
            onPress={() => { setMode('photo'); setGeneratedRoasts([]); setError(null); setSelfieFallback(false); }}
            accessibilityRole="button"
            accessibilityState={{ selected: mode === 'photo' }}
          >
            <Text style={[styles.modeBtnText, mode === 'photo' && styles.modeBtnTextActive]}>
              📷 Photo Roast
            </Text>
            <Text style={[styles.modeCost, mode === 'photo' && styles.modeCostActive]}>
              {ROAST_COSTS.photo} credits
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeBtn, mode === 'text' && styles.modeBtnActive]}
            onPress={() => { setMode('text'); setGeneratedRoasts([]); setError(null); setSelfieFallback(false); }}
            accessibilityRole="button"
            accessibilityState={{ selected: mode === 'text' }}
          >
            <Text style={[styles.modeBtnText, mode === 'text' && styles.modeBtnTextActive]}>
              ✏️ Text Roast
            </Text>
            <Text style={[styles.modeCost, mode === 'text' && styles.modeCostActive]}>
              {ROAST_COSTS.text} credits
            </Text>
          </TouchableOpacity>
        </View>

        {/* Photo upload */}
        {mode === 'photo' && (
          <View style={styles.section}>
            {imageUri ? (
              <View style={styles.imagePreviewWrap}>
                <Image source={{ uri: imageUri }} style={styles.imagePreview} />
                <TouchableOpacity
                  style={styles.changeImageBtn}
                  onPress={() => { setImageUri(null); }}
                >
                  <Text style={styles.changeImageText}>Change Photo</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.uploadRow}>
                <TouchableOpacity
                  style={styles.uploadBtn}
                  onPress={takePhoto}
                  accessibilityLabel="Take a photo"
                >
                  <Text style={styles.uploadBtnEmoji}>📸</Text>
                  <Text style={styles.uploadBtnText}>Camera</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.uploadBtn}
                  onPress={pickImage}
                  accessibilityLabel="Pick from gallery"
                >
                  <Text style={styles.uploadBtnEmoji}>🖼️</Text>
                  <Text style={styles.uploadBtnText}>Gallery</Text>
                </TouchableOpacity>
              </View>
            )}
            <Text style={styles.uploadHint}>
              Max 15MB · JPEG, PNG, WebP, HEIC · Auto-optimised{'\n'}
              Roasts hit hardest on scenes, outfits, food & pets — face-forward selfies
              may be refused by AI content policy.
            </Text>
          </View>
        )}

        {/* Text input */}
        {mode === 'text' && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>What should we roast?</Text>
            {selfieFallback && (
              <View style={styles.fallbackBanner}>
                <Text style={styles.fallbackBannerText}>
                  Selfie roast unavailable — describe your look instead and we'll
                  roast the choices, not the face.
                </Text>
              </View>
            )}
            <TextInput
              style={styles.textArea}
              placeholder={
                selfieFallback
                  ? 'Describe what you want roasted — your outfit, accessories, pose, fashion choices or overall style.'
                  : 'Describe yourself, a situation, or someone who gave you permission to get roasted...'
              }
              placeholderTextColor="#9CA3AF"
              value={inputText}
              onChangeText={setInputText}
              multiline
              maxLength={500}
              textAlignVertical="top"
            />
            <Text style={styles.charCount}>{inputText.length}/500</Text>
          </View>
        )}

        {/* Personality selector */}
        <Text style={styles.sectionLabel}>Choose Personality</Text>
        <View style={styles.personalityGrid}>
          {ROAST_PERSONALITIES.map((p) => (
            <PersonalityCard
              key={p.id}
              personality={p}
              selected={selectedPersonality.id === p.id}
              onSelect={setSelectedPersonality}
            />
          ))}
        </View>

        {/* Intensity slider */}
        <Text style={styles.sectionLabel}>
          Intensity: <Text style={styles.intensityLabel}>{intensityLabels[intensity]}</Text>
        </Text>
        <View style={styles.intensityRow}>
          {[1, 2, 3, 4, 5].map((v) => (
            <TouchableOpacity
              key={v}
              style={[
                styles.intensityBtn,
                intensity >= v && styles.intensityBtnActive,
                intensity === v && styles.intensityBtnCurrent,
              ]}
              onPress={() => setIntensity(v)}
              accessibilityRole="button"
              accessibilityLabel={`Intensity ${v}: ${intensityLabels[v]}`}
            >
              <Text style={styles.intensityBtnText}>{v}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={styles.intensityLabelRow}>
          <Text style={styles.intensityEdge}>Mild 🌶️</Text>
          <Text style={styles.intensityEdge}>Savage 🔥</Text>
        </View>

        {/* Error display */}
        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Selfie refusal fallback action — never auto-submits */}
        {selfieFallback && (
          <TouchableOpacity
            style={styles.fallbackBtn}
            onPress={() => {
              setImageUri(null);
              setGeneratedRoasts([]);
              setSelectedRoast(null);
              setCurrentRoastId(null);
              setError(null);
              setInputText('');
              setMode('text');
              // selectedPersonality and intensity are intentionally preserved.
            }}
            accessibilityRole="button"
            accessibilityLabel="Describe your look instead"
          >
            <Text style={styles.fallbackBtnText}>✍️ Describe your look instead</Text>
          </TouchableOpacity>
        )}

        {/* Generate button */}
        <TouchableOpacity
          style={[styles.generateBtn, (generating || uploading || processing || isGuest) && styles.generateBtnDisabled]}
          onPress={handleGenerate}
          disabled={generating || uploading || processing}
          accessibilityRole="button"
          accessibilityLabel="Generate roast"
        >
          {processing ? (
            <>
              <ActivityIndicator color="#FFFFFF" size="small" />
              <Text style={styles.generateBtnText}> Optimising…</Text>
            </>
          ) : uploading ? (
            <>
              <ActivityIndicator color="#FFFFFF" size="small" />
              <Text style={styles.generateBtnText}> Uploading…</Text>
            </>
          ) : generating ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.generateBtnText}>🔥 Generate Roast</Text>
          )}
        </TouchableOpacity>

        {/* Generated roasts */}
        {generatedRoasts.length > 0 && (
          <View style={styles.resultsSection}>
            <Text style={styles.resultsTitle}>Choose your roast:</Text>
            {generatedRoasts.map((roastText, i) => (
              <TouchableOpacity
                key={i}
                style={[
                  styles.roastOption,
                  selectedRoast === roastText && styles.roastOptionSelected,
                ]}
                onPress={async () => {
                  setSelectedRoast(roastText);
                  // Persist selection to DB so roast-card and history reflect it
                  if (currentRoastId) {
                    await selectRoast(currentRoastId, roastText);
                  }
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: selectedRoast === roastText }}
              >
                <View style={styles.roastOptionHeader}>
                  <Text style={styles.roastOptionNum}>{i + 1}</Text>
                  {selectedRoast === roastText && (
                    <Text style={styles.roastOptionCheck}>✓ Selected</Text>
                  )}
                </View>
                <Text style={styles.roastOptionText}>{roastText}</Text>
              </TouchableOpacity>
            ))}

            {selectedRoast && currentRoastId && (
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.actionBtnPrimary]}
                  onPress={() =>
                    router.push({ pathname: '/roast-card', params: { roastId: currentRoastId } })
                  }
                >
                  <Text style={styles.actionBtnText}>🎴 Create Card</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={async () => {
                    const caption = generateCaption(selectedPersonality.name, selectedRoast);
                    await shareRoastText(caption);
                  }}
                >
                  <Text style={styles.actionBtnText}>📤 Share Text</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Upgrade banner */}
        {!isPro && !user && (
          <UpgradeBanner
            onUpgrade={() => router.push('/paywall')}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  scroll: { flex: 1 },
  content: { padding: 20, paddingBottom: 60 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  title: { fontSize: 26, fontWeight: '800', color: '#FFFFFF' },
  guestBanner: {
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#8B5CF6',
  },
  guestBannerText: { color: '#C4B5FD', fontSize: 14, textAlign: 'center' },
  modeRow: { flexDirection: 'row', gap: 12, marginBottom: 20 },
  modeBtn: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#2D2D2D',
    alignItems: 'center',
  },
  modeBtnActive: { borderColor: '#FF6B2B', backgroundColor: '#2A1A0E' },
  modeBtnText: { color: '#9CA3AF', fontSize: 15, fontWeight: '600' },
  modeBtnTextActive: { color: '#FF6B2B' },
  modeCost: { color: '#6B7280', fontSize: 11, marginTop: 2 },
  modeCostActive: { color: '#FF9A6B' },
  section: { marginBottom: 20 },
  sectionLabel: { color: '#9CA3AF', fontSize: 14, fontWeight: '600', marginBottom: 10, marginTop: 8 },
  imagePreviewWrap: { alignItems: 'center' },
  imagePreview: { width: '100%', height: 240, borderRadius: 14, resizeMode: 'cover' },
  changeImageBtn: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 20,
    backgroundColor: '#1A1A1A',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3D3D3D',
  },
  changeImageText: { color: '#9CA3AF', fontWeight: '600', fontSize: 13 },
  uploadRow: { flexDirection: 'row', gap: 12 },
  uploadBtn: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2D2D2D',
    borderStyle: 'dashed',
  },
  uploadBtnEmoji: { fontSize: 32 },
  uploadBtnText: { color: '#9CA3AF', fontSize: 14, fontWeight: '600', marginTop: 8 },
  uploadHint: { color: '#6B7280', fontSize: 11, textAlign: 'center', marginTop: 8 },
  textArea: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 14,
    color: '#FFFFFF',
    fontSize: 15,
    minHeight: 110,
    borderWidth: 1,
    borderColor: '#2D2D2D',
    lineHeight: 22,
  },
  charCount: { color: '#6B7280', fontSize: 11, textAlign: 'right', marginTop: 4 },
  personalityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 20,
  },
  intensityRow: { flexDirection: 'row', gap: 10, marginBottom: 6 },
  intensityBtn: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#2D2D2D',
  },
  intensityBtnActive: { borderColor: '#FF6B2B', backgroundColor: '#2A1A0E' },
  intensityBtnCurrent: { backgroundColor: '#FF6B2B', borderColor: '#FF6B2B' },
  intensityBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  intensityLabelRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 20 },
  intensityEdge: { color: '#6B7280', fontSize: 12 },
  intensityLabel: { color: '#FF6B2B' },
  errorBox: {
    backgroundColor: '#3A1515',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
    borderLeftWidth: 3,
    borderLeftColor: '#FF4444',
  },
  errorText: { color: '#FF8888', fontSize: 14 },
  fallbackBanner: {
    backgroundColor: '#2A1A0E',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#FF6B2B',
  },
  fallbackBannerText: { color: '#FFB08A', fontSize: 12, lineHeight: 17 },
  fallbackBtn: {
    backgroundColor: '#8B5CF6',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 14,
  },
  fallbackBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  generateBtn: {
    backgroundColor: '#FF6B2B',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 24,
  },
  generateBtnDisabled: { opacity: 0.6 },
  generateBtnText: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  resultsSection: { marginBottom: 24 },
  resultsTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 14 },
  roastOption: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: '#2D2D2D',
  },
  roastOptionSelected: { borderColor: '#FF6B2B', backgroundColor: '#2A1A0E' },
  roastOptionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  roastOptionNum: {
    color: '#FF6B2B',
    fontSize: 13,
    fontWeight: '800',
    backgroundColor: '#2A1A0E',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  roastOptionCheck: { color: '#FF6B2B', fontSize: 12, fontWeight: '700' },
  roastOptionText: { color: '#E5E7EB', fontSize: 15, lineHeight: 22 },
  actionRow: { gap: 10, marginTop: 10 },
  actionBtn: { borderRadius: 10, paddingVertical: 13, alignItems: 'center' },
  actionBtnPrimary: { backgroundColor: '#8B5CF6' },
  actionBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
