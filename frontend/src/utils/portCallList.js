// Voyage port-call list helpers (sprint voyage-port-calls-2026-12-03). Pure; mirrors backend voyageRun.logic:
// calls are round legs only, each at most once, the first / last stay the voyage's start / end leg.
// legs: round-ports rows [{ legKey, sequence, portId, name, code }]; keys: ordered legKeys.

const sorted = (legs) => [...(legs || [])].sort((a, b) => a.sequence - b.sequence);

/** The plain run start -> end over the legs (forward or backward), as the server builds it without a list. */
export const defaultKeys = (legs, fromKey, toKey) => {
  const s = sorted(legs);
  const i = s.findIndex((l) => l.legKey === fromKey);
  const j = s.findIndex((l) => l.legKey === toKey);
  if (i < 0 || j < 0 || i === j) return [];
  const step = i < j ? 1 : -1;
  const out = [];
  for (let k = i; k !== j + step; k += step) out.push(s[k].legKey);
  return out;
};

export const isCustom = (legs, fromKey, toKey, keys) => {
  const plain = defaultKeys(legs, fromKey, toKey);
  return plain.length !== keys.length || plain.some((k, i) => k !== keys[i]);
};

/** Move the call at index i by delta (-1 up, +1 down); the first and last calls never move, nothing moves onto them. */
export const moveKey = (keys, i, delta) => {
  const j = i + delta;
  if (i <= 0 || i >= keys.length - 1 || j <= 0 || j >= keys.length - 1) return keys;
  const out = [...keys];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
};

/** Remove an intermediate call (the first and last stay). */
export const removeKey = (keys, i) => (i <= 0 || i >= keys.length - 1 ? keys : keys.filter((_, k) => k !== i));

/** Add a round leg just before the last call (then move it with up / down); ignored when already called. */
export const addKey = (keys, legKey) => (!legKey || keys.includes(legKey) || keys.length < 2 ? keys : [...keys.slice(0, -1), legKey, keys[keys.length - 1]]);

/** Legs not yet in the list, in route order. */
export const unusedLegs = (legs, keys) => sorted(legs).filter((l) => !keys.includes(l.legKey));

/** First problem of the list (same message wording as the server), or null. */
export const listProblem = (legs, keys) => {
  if (keys.length < 2) return 'A voyage needs at least 2 port calls';
  const byKey = new Map((legs || []).map((l) => [l.legKey, l]));
  for (let k = 0; k < keys.length - 1; k++) {
    const a = byKey.get(keys[k]); const b = byKey.get(keys[k + 1]);
    if (a && b && String(a.portId) === String(b.portId)) return `Port calls ${k + 1} and ${k + 2} are the same port`;
  }
  return null;
};
