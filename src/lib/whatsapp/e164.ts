/** E.164 normalisation and validation for WhatsApp numbers. */

const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

export function maskPhone(phone: string): string {
  if (phone.length <= 5) return "***";
  return `${phone.slice(0, 3)}***${phone.slice(-2)}`;
}

/**
 * Accepts a country dial code (default +91) plus a national number, strips
 * separators/spaces, and validates the result as E.164.
 */
export function normalizeToE164(input: string, defaultCountryCode = "+91"): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let candidate: string;
  if (trimmed.startsWith("+")) {
    candidate = "+" + trimmed.slice(1).replace(/[^\d]/g, "");
  } else {
    const code = defaultCountryCode.startsWith("+")
      ? defaultCountryCode
      : `+${defaultCountryCode}`;
    const digits = trimmed.replace(/[^\d]/g, "");
    candidate = `${code}${digits}`;
  }

  return E164_PATTERN.test(candidate) ? candidate : null;
}

export function isValidE164(value: string): boolean {
  return E164_PATTERN.test(value);
}
