import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

/** Turns whatever a spreadsheet gave us (number, "9.87E+9", " 98765 43210 ") into a plain string. */
export function normalizeRaw(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw.toFixed(0) : '';
  let s = String(raw).trim();
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(s)) s = Number(s).toFixed(0);
  else if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s;
}

const safeParse = (value, country) => {
  try {
    return parsePhoneNumberFromString(value, country);
  } catch {
    return undefined;
  }
};

/**
 * Validate and normalise one phone number.
 * Returns { ok:true, phone:'919876543210', e164:'+919876543210', country:'IN' }
 * or      { ok:false, reason:'empty' | 'no_digits' | 'too_short' | 'too_long' | 'invalid_number' }
 */
export function cleanPhone(raw, defaultCountry = 'IN') {
  let s = normalizeRaw(raw);
  if (!s) return { ok: false, reason: 'empty' };

  // "98765 43210 / 91234 56789" -> take the first number
  s = s.split(/[/,;\n]|\sor\s/i)[0].trim();

  let digits = s.replace(/[^\d+]/g, '');
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`;
  const onlyDigits = digits.replace(/\D/g, '');
  if (!onlyDigits) return { ok: false, reason: 'no_digits' };
  if (onlyDigits.length < 7) return { ok: false, reason: 'too_short' };
  if (onlyDigits.length > 15) return { ok: false, reason: 'too_long' };

  let pn;
  if (digits.startsWith('+')) {
    pn = safeParse(digits);
  } else {
    pn = safeParse(digits, defaultCountry);
    if (!pn?.isValid()) {
      // Maybe the country code is already there without a plus sign (919876543210)
      const alt = safeParse(`+${digits}`);
      if (alt?.isValid()) pn = alt;
    }
  }
  if (!pn || !pn.isValid()) return { ok: false, reason: 'invalid_number' };
  return { ok: true, phone: pn.number.slice(1), e164: pn.number, country: pn.country };
}

export const REASON_TEXT = {
  empty: 'Phone number is empty',
  no_digits: 'Phone number has no digits',
  too_short: 'Phone number is too short',
  too_long: 'Phone number is too long',
  invalid_number: 'Not a valid phone number for its country',
};
