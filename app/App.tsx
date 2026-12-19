import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import type { ComponentType, Ref } from 'react';
import mobileAds, {
  AdEventType,
  AdsConsent,
  AdsConsentPrivacyOptionsRequirementStatus,
  BannerAd,
  BannerAdSize,
  InterstitialAd,
  RewardedAd,
  RewardedAdEventType,
  TestIds,
} from 'react-native-google-mobile-ads';
import WEB_HTML from './src/webapp';

// Page the bundled app pretends to live on, so `data/latest.json` and
// `privacy.html` resolve to the GitHub Pages site.
const BASE_URL = 'https://mininas1125-dotcom.github.io/lucky-picks/';

// While the app is in closed testing VIP is free (no billing yet).
const TESTER_PREVIEW = true;

const IDS = {
  android: {
    banner: 'ca-app-pub-1692554370006495/4649071181',
    interstitial: 'ca-app-pub-1692554370006495/4272474696',
    rewarded: 'ca-app-pub-1692554370006495/2113215210',
  },
  ios: {
    banner: 'ca-app-pub-1692554370006495/6599255137',
    interstitial: 'ca-app-pub-1692554370006495/6415935656',
    rewarded: 'ca-app-pub-1692554370006495/8986258675',
  },
};
const real = Platform.OS === 'ios' ? IDS.ios : IDS.android;
const AD = __DEV__
  ? { banner: TestIds.ADAPTIVE_BANNER, interstitial: TestIds.INTERSTITIAL, rewarded: TestIds.REWARDED }
  : real;

// react-native-webview's class typings clash with React 19.3 types; same component, looser type.
type WebView = RNWebView;
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<RNWebView> }>;

const GENERATES_PER_INTERSTITIAL = 3;
const MIN_GAP_MS = 90_000;

type WebMsg =
  | { type: 'ready' }
  | { type: 'generated' }
  | { type: 'rewarded' }
  | { type: 'privacy' }
  | { type: 'screen'; tab: string; vip: boolean };

export default function App() {
  const web = useRef<WebView>(null);
  const [adsReady, setAdsReady] = useState(false);
  const [privacyRequired, setPrivacyRequired] = useState(false);
  const [screen, setScreen] = useState({ tab: 'pick', vip: false });
  const interstitial = useRef<InterstitialAd | null>(null);
  const interstitialLoaded = useRef(false);
  const generates = useRef(0);
  const lastShown = useRef(0);

  const callWeb = useCallback((js: string) => {
    web.current?.injectJavaScript(`try{${js}}catch(e){};true;`);
  }, []);

  // Consent (UMP) first, then start the ads SDK.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await AdsConsent.gatherConsent();
      } catch {
        // Consent form could not be shown; ads stay off unless allowed below.
      }
      try {
        const info = await AdsConsent.getConsentInfo();
        if (cancelled) return;
        setPrivacyRequired(
          info.privacyOptionsRequirementStatus === AdsConsentPrivacyOptionsRequirementStatus.REQUIRED,
        );
        if (info.canRequestAds) {
          await mobileAds().initialize();
          if (!cancelled) setAdsReady(true);
        }
      } catch {
        // Leave ads disabled.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    callWeb(`window.lpNative&&lpNative.setPrivacyRequired(${privacyRequired})`);
  }, [privacyRequired, callWeb]);

  // Keep one interstitial preloaded.
  const loadInterstitial = useCallback(() => {
    const ad = InterstitialAd.createForAdRequest(AD.interstitial);
    interstitialLoaded.current = false;
    ad.addAdEventListener(AdEventType.LOADED, () => {
      interstitialLoaded.current = true;
    });
    ad.addAdEventListener(AdEventType.CLOSED, () => loadInterstitial());
    ad.addAdEventListener(AdEventType.ERROR, () => {
      setTimeout(loadInterstitial, 60_000);
    });
    ad.load();
    interstitial.current = ad;
  }, []);

  useEffect(() => {
    if (adsReady) loadInterstitial();
  }, [adsReady, loadInterstitial]);

  const maybeShowInterstitial = useCallback(() => {
    generates.current += 1;
    if (!adsReady || generates.current < GENERATES_PER_INTERSTITIAL) return;
    if (Date.now() - lastShown.current < MIN_GAP_MS) return;
    if (!interstitialLoaded.current || !interstitial.current) return;
    generates.current = 0;
    lastShown.current = Date.now();
    interstitial.current.show().catch(() => loadInterstitial());
  }, [adsReady, loadInterstitial]);

  const showRewarded = useCallback(() => {
    if (!adsReady) {
      callWeb('lpNative.rewardFailed()');
      return;
    }
    const ad = RewardedAd.createForAdRequest(AD.rewarded);
    let earned = false;
    const done = () => {
      unsubs.forEach((u) => u());
      callWeb(earned ? 'lpNative.rewardGranted()' : 'lpNative.rewardCancelled()');
    };
    const unsubs = [
      ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
        ad.show().catch(() => {
          unsubs.forEach((u) => u());
          callWeb('lpNative.rewardFailed()');
        });
      }),
      ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
      }),
      ad.addAdEventListener(AdEventType.CLOSED, done),
      ad.addAdEventListener(AdEventType.ERROR, () => {
        unsubs.forEach((u) => u());
        callWeb('lpNative.rewardFailed()');
      }),
    ];
    ad.load();
  }, [adsReady, callWeb]);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let msg: WebMsg;
      try {
        msg = JSON.parse(e.nativeEvent.data);
      } catch {
        return;
      }
      switch (msg.type) {
        case 'ready':
          callWeb(`lpNative.setPrivacyRequired(${privacyRequired})`);
          break;
        case 'generated':
          maybeShowInterstitial();
          break;
        case 'rewarded':
          showRewarded();
          break;
        case 'privacy':
          AdsConsent.showPrivacyOptionsForm().catch(() => undefined);
          break;
        case 'screen':
          setScreen({ tab: msg.tab, vip: msg.vip });
          break;
      }
    },
    [callWeb, maybeShowInterstitial, privacyRequired, showRewarded],
  );

  const showBanner = adsReady && !screen.vip && (screen.tab === 'results' || screen.tab === 'stats');

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <WebView
          ref={web}
          style={styles.web}
          originWhitelist={['*']}
          source={{ html: WEB_HTML, baseUrl: BASE_URL }}
          injectedJavaScriptBeforeContentLoaded={`window.__LP_NATIVE__=${JSON.stringify({
            testerPreview: TESTER_PREVIEW,
            platform: Platform.OS,
          })};true;`}
          domStorageEnabled
          javaScriptEnabled
          setSupportMultipleWindows={false}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={(req: { url: string }) => {
            const u = req.url;
            if (u === BASE_URL || u.startsWith('about:') || u.startsWith('data:') || u.startsWith(BASE_URL + '#')) {
              return true;
            }
            Linking.openURL(u).catch(() => undefined);
            return false;
          }}
        />
        {showBanner && (
          <View style={styles.banner}>
            <BannerAd unitId={AD.banner} size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER} />
          </View>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#ffffff' },
  web: { flex: 1 },
  banner: { alignItems: 'center', backgroundColor: '#ffffff' },
});
