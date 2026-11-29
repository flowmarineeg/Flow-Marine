// Back from a detail page to where you came from: History lists add ?back=<history url> to their detail links.
// Only a /history address is ever accepted, so the parameter cannot send anyone elsewhere.

export const withBack = (path, back) => (back ? `${path}${path.includes('?') ? '&' : '?'}back=${encodeURIComponent(back)}` : path);

/** Call from a click handler (reads the address bar). `fallback` = the page's usual Back target. */
export const backTarget = (fallback) => {
  if (typeof window === 'undefined') return fallback;
  const back = new URLSearchParams(window.location.search).get('back');
  return back && (back === '/history' || back.startsWith('/history?')) ? back : fallback;
};
