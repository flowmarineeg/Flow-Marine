// Round code preview (2026-12-03): mirrors backend modules/rounds/roundCode.logic.js roundPrefix.
// The server sets the real code (<PREFIX>R<NNNN>, one counter per prefix) when the round is created.
export const FALLBACK_PREFIX = 'VSL';

export const roundPrefix = (vesselName) => {
  const chars = String(vesselName ?? '').normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return chars.slice(0, 3) || FALLBACK_PREFIX;
};
