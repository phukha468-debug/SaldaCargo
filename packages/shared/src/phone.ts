/**
 * Phone number formatting, input masking, and storage normalization utilities.
 *
 * Conventions:
 * - Display / Input mask (RU mobile): `+7 (999) 123-45-67`
 * - Storage (DB / E.164):             `+79991234567`
 * - Short / landline numbers (e.g. `6-44-26`) are preserved as-is without corruption.
 */

function formatRuLocalDigits(localDigits: string): string {
  const d = localDigits.slice(0, 10);
  if (d.length === 0) return '+7';
  if (d.length <= 3) return `+7 (${d}`;
  if (d.length <= 6) return `+7 (${d.slice(0, 3)}) ${d.slice(3)}`;
  if (d.length <= 8) return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
}

/**
 * Formats a stored Russian phone number for human-readable display.
 * `"+79991234567"` / `"89991234567"` / `"9991234567"` -> `"+7 (999) 123-45-67"`.
 * Non-Russian or short landline numbers are returned unchanged.
 */
export function formatPhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return formatRuLocalDigits(digits.slice(1));
  }
  if (digits.length === 10 && digits.startsWith('9')) {
    return formatRuLocalDigits(digits);
  }
  if (digits.length === 10) {
    return formatRuLocalDigits(digits);
  }
  return trimmed;
}

/**
 * Progressive input mask for typing or pasting phone numbers.
 * Applies `+7 (XXX) XXX-XX-XX` for Russian numbers (`+7`, `7`, `8`, or `9...`).
 * Preserves non-Russian/short landline inputs (e.g. `6-44-26`) without breaking them.
 */
export function formatPhoneInput(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trimStart();
  if (!trimmed) return '';

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 0) {
    return trimmed === '+' ? '+' : '';
  }

  // Russian phone starts with +7, 7, 8, or mobile 9
  const startsWithPlus7 = trimmed.startsWith('+7');
  const startsWith7or8 = digits.startsWith('7') || digits.startsWith('8');
  const startsWith9 = digits.startsWith('9');

  if (startsWithPlus7 || startsWith7or8) {
    const local = digits.slice(1);
    return formatRuLocalDigits(local);
  }

  if (startsWith9 && !trimmed.startsWith('+')) {
    return formatRuLocalDigits(digits);
  }

  // Other formats (e.g. local landline `6-44-26` or foreign `+375...`) — keep untouched
  return trimmed;
}

/**
 * Normalizes a Russian phone number to E.164 (`+7XXXXXXXXXX`) for DB storage,
 * authentication lookup, and search consistency.
 * Non-Russian/short numbers are returned trimmed as-is.
 */
export function normalizePhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return `+7${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `+7${digits}`;
  }
  return trimmed;
}

/**
 * Same as `normalizePhone`, returning `null` for empty/blank values.
 */
export function normalizePhoneOrNull(raw: string | null | undefined): string | null {
  const normalized = normalizePhone(raw);
  return normalized ? normalized : null;
}
