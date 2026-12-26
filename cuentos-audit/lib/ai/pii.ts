import 'server-only';

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL = /https?:\/\/\S+/gi;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/g;

export function containsLikelyPersonalData(value: string) {
  // Fresh non-global expressions avoid RegExp.lastIndex state leaking between calls.
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value)
    || /https?:\/\/\S+/i.test(value)
    || /(?:\+?\d[\d\s().-]{7,}\d)/.test(value);
}

/**
 * Only non-identifying creative context is sent to external inference.
 * Account identity, child nickname, contact data and URLs stay local.
 */
export function sanitizeExternalPromptText(value: string, maxLength = 800) {
  return value
    .replace(EMAIL, '[dato omitido]')
    .replace(URL, '[enlace omitido]')
    .replace(PHONE, '[dato omitido]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}
