// Back from a detail page to where you came from: the vessel pages (Operations and History) add ?back=<their url> to their detail
// links. Only a /history or /operations address is ever accepted, so the parameter cannot send anyone elsewhere.

export const withBack = (path, back) => (back ? `${path}${path.includes('?') ? '&' : '?'}back=${encodeURIComponent(back)}` : path);

const isOwnAddress = (back) => !!back && /^\/(history|operations)(\/|\?|$)/.test(back) && !back.includes('//');

/** Call from a click handler (reads the address bar). `fallback` = the page's usual Back target. */
export const backTarget = (fallback = '/operations') => {
  if (typeof window === 'undefined') return fallback;
  const back = new URLSearchParams(window.location.search).get('back');
  return isOwnAddress(back) ? back : fallback;
};
