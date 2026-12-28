// Google Mobile Ads, loaded only when the build includes it.
// A build made with EXPO_PUBLIC_NO_ADS=1 (the "noads" profile) leaves the ads SDK out
// completely, which is used to diagnose start-up crashes.
type GMA = typeof import('react-native-google-mobile-ads');

export const NO_ADS = process.env.EXPO_PUBLIC_NO_ADS === '1';
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const G: GMA | null = NO_ADS ? null : require('react-native-google-mobile-ads');
