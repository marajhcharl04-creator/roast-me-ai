/**
 * lib/sharing.ts — Central sharing utilities for Roast Me AI
 *
 * Handles:
 *  - Roast card image capture (square 1:1 and portrait 9:16)
 *  - Caption generation
 *  - Native share sheet (expo-sharing + RN Share)
 *  - Copy roast text (expo-clipboard)
 *  - Save to camera roll (expo-media-library on native, download link on web)
 *  - Web Share API fallback
 *
 * Security:
 *  - Never includes private storage paths, user IDs or auth tokens in shared content
 *  - Only includes roast text and persona artwork
 *  - Private uploaded photos are NOT included automatically
 */

import { Platform, Share } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as Clipboard from 'expo-clipboard';
// expo-file-system SDK 56 moved to a new API (File/Directory/Paths).
// The legacy API (cacheDirectory, copyAsync) is still available via the
// /legacy sub-path and is the correct choice here until the app migrates.
import * as FileSystem from 'expo-file-system/legacy';
// expo-media-library is native-only — imported lazily to avoid crashing the
// web SSR renderer which cannot load native modules.
let MediaLibrary: typeof import('expo-media-library') | null = null;
if (Platform.OS !== 'web') {
  // Dynamic require is safe here: this branch never executes in the SSR pass
  // because Platform.OS is statically 'web' during Metro's static rendering.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MediaLibrary = require('expo-media-library');
}

// ─── App link ────────────────────────────────────────────────────────────────
// Evaluated lazily so Metro's SSR renderer doesn't throw on module load.
// Use the verified EAS project URL until a production domain is confirmed.
// All callers must use getAppLink() — the returned value respects
// EXPO_PUBLIC_SITE_URL so the production domain is used once deployed.
export function getAppLink(): string {
  return (
    (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_SITE_URL) ||
    'https://expo.dev/@kyle0404s-team/roastme-ai'
  );
}
// APP_LINK removed — was a stale hardcoded duplicate of getAppLink().
// Import getAppLink() instead.

// ─── Caption ─────────────────────────────────────────────────────────────────
export function generateCaption(personalityName: string, roastText: string): string {
  const intros = [
    'Well, that escalated quickly 😂🔥',
    'I did not expect that 💀🔥',
    'Absolutely destroyed 😭🔥',
    'No survivors 🔥',
    'They did not hold back 😂',
  ];
  const intro = intros[Math.floor(Math.random() * intros.length)];
  const preview =
    roastText.length > 80 ? roastText.slice(0, 77) + '…' : roastText;
  return (
    `${intro}\n\n` +
    `${personalityName} just roasted me: "${preview}"\n\n` +
    `Think you can take a roast? Try Roast Me AI 🔥\n${getAppLink()}`
  );
}

// ─── Share image + caption ────────────────────────────────────────────────────
export async function shareRoastImage(
  imageUri: string,
  caption: string
): Promise<void> {
  if (Platform.OS === 'web') {
    // Web Share API
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        // Attempt to share the image as a File if the browser supports it
        const response = await fetch(imageUri);
        const blob = await response.blob();
        const file = new File([blob], 'roast-card.png', { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], text: caption });
          return;
        }
      } catch {
        // Fall through to text-only share
      }
      // Text-only share
      try {
        await navigator.share({ text: caption });
        return;
      } catch {
        // User cancelled or share not available
      }
    }
    // Final fallback: download the image
    const a = document.createElement('a');
    a.href = imageUri;
    a.download = 'roast-card.png';
    a.click();
    return;
  }

  // Native
  if (await Sharing.isAvailableAsync()) {
    const normalUri =
      Platform.OS === 'android'
        ? imageUri.startsWith('file://')
          ? imageUri
          : `file://${imageUri}`
        : imageUri;
    await Sharing.shareAsync(normalUri, {
      mimeType: 'image/png',
      dialogTitle: 'Share your roast card',
    });
  } else {
    // Fallback to text share
    await Share.share({ message: caption });
  }
}

// ─── Copy roast text ──────────────────────────────────────────────────────────
export async function copyRoastText(roastText: string): Promise<void> {
  await Clipboard.setStringAsync(roastText);
}

// ─── Save image to device ─────────────────────────────────────────────────────
export type SaveResult =
  | { ok: true }
  | { ok: false; reason: 'permission_denied' | 'error'; message?: string };

export async function saveRoastImage(imageUri: string): Promise<SaveResult> {
  if (Platform.OS === 'web') {
    // Web: trigger a download
    try {
      const a = document.createElement('a');
      a.href = imageUri;
      a.download = `roast-card-${Date.now()}.png`;
      a.click();
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: 'error', message: String(e) };
    }
  }

  // Native: request media library permission then save
  const { status } = await MediaLibrary!.requestPermissionsAsync();
  if (status !== 'granted') {
    return { ok: false, reason: 'permission_denied' };
  }

  try {
    let saveUri = imageUri;
    if (Platform.OS === 'android' && !imageUri.startsWith('file://')) {
      const dest = FileSystem.cacheDirectory + `roast-card-${Date.now()}.png`;
      await FileSystem.copyAsync({ from: imageUri, to: dest });
      saveUri = dest;
    }
    await MediaLibrary!.saveToLibraryAsync(saveUri);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      reason: 'error',
      message: e instanceof Error ? e.message : 'Unknown error',
    };
  }
}

// ─── Share text only (fallback) ───────────────────────────────────────────────
export async function shareRoastText(caption: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ text: caption });
        return;
      } catch {
        // User cancelled
      }
    }
    // Clipboard fallback on web
    await Clipboard.setStringAsync(caption);
    return;
  }
  await Share.share({ message: caption });
}
