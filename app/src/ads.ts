// Google Mobile Ads, loaded lazily after the app has started.
// - EXPO_PUBLIC_NO_ADS=1 ("noads" profiles) leaves the ads SDK out completely.
// - Loading is wrapped so a failure inside the ads library turns ads off instead of
//   crashing the app; the reason is kept in adsError.
type GMA = typeof import('react-native-google-mobile-ads');

export const NO_ADS = process.env.EXPO_PUBLIC_NO_ADS === '1';
export let G: GMA | null = null;
export let adsError = '';

export function initAds(): GMA | null {
  if (G || NO_ADS || adsError) return G;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    G = require('react-native-google-mobile-ads') as GMA;
  } catch (e) {
    adsError = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    G = null;
  }
  return G;
}
