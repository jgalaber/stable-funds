import { sha256 as digest } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/** Identical UTF-8 SHA-256 in the browser and offline tools; preserves existing audit IDs. */
export function sha256(value: string): string {
  return bytesToHex(digest(new TextEncoder().encode(value)));
}
