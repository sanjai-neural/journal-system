/**
 * ISSN: eight characters as NNNN-NNNC. The last is a check digit: weights 8 down to 2 over the first seven digits,
 * modulo 11; a result of 10 is written X.
 */
export const ISSN_PATTERN = /^\d{4}-\d{3}[\dX]$/;

export function issnCheckDigit(firstSeven: string): string {
  const sum = [...firstSeven].reduce((total, digit, i) => total + Number(digit) * (8 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  return check === 10 ? 'X' : String(check);
}

export function isValidIssn(value: string): boolean {
  if (!ISSN_PATTERN.test(value)) return false;
  const digits = value.replace('-', '');
  return issnCheckDigit(digits.slice(0, 7)) === digits[7];
}
