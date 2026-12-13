/**
 * imageOptimiser.ts
 *
 * Device-side image optimisation for Roast Me AI.
 *
 * Pipeline (in order):
 *   1. Validate MIME type against an allow-list.
 *   2. Reject files larger than MAX_INPUT_SIZE_BYTES (15 MB).
 *   3. Resize proportionally so the longest edge ≤ MAX_DIMENSION (1024 px).
 *      Never upscale — images already within the limit pass through unchanged.
 *   4. Convert to JPEG and compress at PRIMARY_QUALITY (0.82).
 *   5. If the result still exceeds MAX_OUTPUT_SIZE_BYTES (1 MB), re-compress
 *      at FALLBACK_QUALITY (0.65) for a second attempt.
 *   6. Return { uri, width, height, mimeType: 'image/jpeg', fileSize? }.
 *
 * EXIF orientation:
 *   expo-image-manipulator applies EXIF orientation automatically on native
 *   platforms when it decodes the source image, so we do not need to read
 *   the EXIF data manually.
 *
 * Usage:
 *   import { optimiseImage, type OptimisedImage } from '@/lib/imageOptimiser';
 *
 *   const result = await optimiseImage(asset);
 *   if (!result.ok) {
 *     showError(result.error);
 *     return;
 *   }
 *   // result.image.uri  — local file URI, always a JPEG
 *   // result.image.mimeType — 'image/jpeg'
 */

import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import type { ImagePickerAsset } from 'expo-image-picker';

// ─── Configuration ────────────────────────────────────────────────────────────

/** Longest edge cap in pixels. Never upscale. */
const MAX_DIMENSION = 1024;

/** Pre-processing input size cap. Reject anything larger than this. */
const MAX_INPUT_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

/** Target output size. Trigger a second-pass re-compress if exceeded. */
const MAX_OUTPUT_SIZE_BYTES = 1 * 1024 * 1024; // 1 MB

/** Primary quality: targets ~200–400 KB for a typical photo. */
const PRIMARY_QUALITY = 0.82;

/** Fallback quality: used when primary output exceeds 1 MB. */
const FALLBACK_QUALITY = 0.65;

/** Supported input MIME types. All are converted to JPEG on output. */
const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
] as const;

type AllowedMime = (typeof ALLOWED_MIME_TYPES)[number];

// ─── Public types ─────────────────────────────────────────────────────────────

export interface OptimisedImage {
  /** Local file URI pointing to the optimised JPEG. */
  uri: string;
  width: number;
  height: number;
  mimeType: 'image/jpeg';
  /**
   * File size of the optimised image in bytes.
   * Undefined if FileSystem.getInfoAsync was unavailable (web).
   */
  fileSize?: number;
}

export type OptimiseResult =
  | { ok: true; image: OptimisedImage }
  | { ok: false; error: string };

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Derive an approximate MIME type from a URI's extension when the asset
 * does not declare one.
 */
function mimeFromUri(uri: string): string | null {
  const ext = uri.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif',
  };
  return map[ext] ?? null;
}

/**
 * Compute new dimensions keeping the original aspect ratio, capping the
 * longest edge at `limit`. Returns the original dimensions if already small.
 */
function computeTargetDimensions(
  width: number,
  height: number,
  limit: number
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= limit) {
    return { width, height }; // already fits — no upscale
  }
  const scale = limit / longest;
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

/**
 * Run manipulateAsync and compress to JPEG at the given quality.
 * Applies a resize action only if the target dimensions differ from the source.
 */
async function compress(
  uri: string,
  srcWidth: number,
  srcHeight: number,
  quality: number
): Promise<ImageManipulator.ImageResult> {
  const { width: tw, height: th } = computeTargetDimensions(
    srcWidth,
    srcHeight,
    MAX_DIMENSION
  );

  const actions: ImageManipulator.Action[] = [];

  if (tw !== srcWidth || th !== srcHeight) {
    actions.push({ resize: { width: tw, height: th } });
  }

  return ImageManipulator.manipulateAsync(uri, actions, {
    compress: quality,
    format: ImageManipulator.SaveFormat.JPEG,
  });
}

/**
 * Try to read the file size of a local URI using expo-file-system.
 * Returns undefined on web or if the call fails.
 */
async function tryGetFileSize(uri: string): Promise<number | undefined> {
  try {
    if (!FileSystem.getInfoAsync) return undefined;
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists && 'size' in info) {
      return (info as FileSystem.FileInfo & { size: number }).size;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * Optimise an image selected by expo-image-picker.
 *
 * Returns `{ ok: true, image }` on success or `{ ok: false, error }` with a
 * user-facing message on failure.
 */
export async function optimiseImage(
  asset: ImagePickerAsset
): Promise<OptimiseResult> {
  // ── 1. Validate MIME type ──────────────────────────────────────────────────
  const declaredMime = (asset.mimeType ?? mimeFromUri(asset.uri) ?? '').toLowerCase();

  if (!ALLOWED_MIME_TYPES.includes(declaredMime as AllowedMime)) {
    return {
      ok: false,
      error:
        declaredMime
          ? `Unsupported image format: ${declaredMime}. Please use JPEG, PNG, WebP, or HEIC.`
          : 'Could not determine image format. Please use JPEG, PNG, WebP, or HEIC.',
    };
  }

  // ── 2. Validate pre-processing file size ───────────────────────────────────
  if (asset.fileSize && asset.fileSize > MAX_INPUT_SIZE_BYTES) {
    const sizeMB = (asset.fileSize / 1024 / 1024).toFixed(1);
    return {
      ok: false,
      error: `Image is too large (${sizeMB} MB). The maximum supported size is 15 MB.`,
    };
  }

  // ── 3 & 4. Primary compress + resize ──────────────────────────────────────
  let result: ImageManipulator.ImageResult;
  try {
    result = await compress(
      asset.uri,
      asset.width,
      asset.height,
      PRIMARY_QUALITY
    );
  } catch (err) {
    console.warn('[imageOptimiser] primary compress failed:', err);
    return {
      ok: false,
      error:
        'Image processing failed. The image may be corrupted or in an unsupported format.',
    };
  }

  // ── 5. Check output size; re-compress if needed ────────────────────────────
  let fileSize = await tryGetFileSize(result.uri);

  if (fileSize !== undefined && fileSize > MAX_OUTPUT_SIZE_BYTES) {
    try {
      const second = await compress(
        result.uri,
        result.width,
        result.height,
        FALLBACK_QUALITY
      );
      result = second;
      fileSize = await tryGetFileSize(result.uri);
    } catch (err) {
      // Fallback compress failed — keep the primary result, it's just a bit big.
      console.warn('[imageOptimiser] fallback compress failed, using primary result:', err);
    }
  }

  // ── 6. Return ──────────────────────────────────────────────────────────────
  return {
    ok: true,
    image: {
      uri: result.uri,
      width: result.width,
      height: result.height,
      mimeType: 'image/jpeg',
      fileSize,
    },
  };
}
