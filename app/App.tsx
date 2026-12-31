import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform, StyleSheet, View } from 'react-native';
import {
  deepLinkToSubscriptions,
  fetchProducts,
  finishTransaction,
  getActiveSubscriptions,
  initConnection,
  isEligibleForIntroOfferIOS,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  restorePurchases,
  type Product,
  type ProductSubscription,
  type Purchase,
  type SubscriptionOffer,
} from 'expo-iap';

const trialOffer = (p: unknown): SubscriptionOffer | null => {
  const offers = (p as { subscriptionOffers?: SubscriptionOffer[] | null } | null)?.subscriptionOffers ?? [];
  return offers.find((o) => o.paymentMode === 'free-trial') ?? null;
};

const offerDays = (o: SubscriptionOffer): number => {
  const per = { day: 1, week: 7, month: 30, year: 365 } as Record<string, number>;
  const unit = per[o.period?.unit ?? ''] ?? 0;
  return unit * (o.period?.value ?? 1) * (o.periodCount ?? o.numberOfPeriodsIOS ?? 1);
};
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import type { ComponentType, Ref } from 'react';
import type { InterstitialAd } from 'react-native-google-mobile-ads';
import { G, adsError, initAds } from './src/ads';
import WEB_HTML from './src/webapp';

// Page the bundled app pretends to live on, so `data/latest.json` and
// `privacy.html` resolve to the GitHub Pages site.
const BASE_URL = 'https://mininas1125-dotcom.github.io/lucky-picks/';

// Real subscriptions are on. Set to true only for a build where VIP should be free.
const TESTER_PREVIEW = false;

// Same product ID in App Store Connect and Google Play Console.
const VIP_SKU = 'luckypicks_vip_monthly';
const PACKAGE = 'com.swiftadhk.luckypicks';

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
  ? { banner: G?.TestIds.ADAPTIVE_BANNER ?? '', interstitial: G?.TestIds.INTERSTITIAL ?? '', rewarded: G?.TestIds.REWARDED ?? '' }
  : real;

// react-native-webview's class typings clash with React 19.3 types; same component, looser type.
type WebView = RNWebView;
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<RNWebView> }>;

// Pacing (first day free of full-screen ads, every 5th generate, 3 min apart, max 4/day)
// is decided by the web page and stored on the phone; see adPace() in index.html.

type WebMsg =
  | { type: 'ready' }
  | { type: 'interstitial' }
  | { type: 'rewarded' }
  | { type: 'privacy' }
  | { type: 'buy' }
  | { type: 'restore' }
  | { type: 'manage' }
  | { type: 'screen'; tab: string; vip: boolean };

export default function App() {
  const web = useRef<WebView>(null);
  const [adsReady, setAdsReady] = useState(false);
  const [bannerLoaded, setBannerLoaded] = useState(false);
  const [privacyRequired, setPrivacyRequired] = useState(false);
  const [screen, setScreen] = useState({ tab: 'pick', vip: false });
  const interstitial = useRef<InterstitialAd | null>(null);
  const iapReady = useRef(false);
  const vipProduct = useRef<Product | ProductSubscription | null>(null);
  const webVip = useRef<boolean | null>(null);
  const webPrice = useRef('');
  const webTrial = useRef(0);
  const pending = useRef(false);
  const handledTx = useRef(new Set<string>());
  const interstitialLoaded = useRef(false);

  const callWeb = useCallback((js: string) => {
    web.current?.injectJavaScript(`try{${js}}catch(e){};true;`);
  }, []);

  const pushVip = useCallback(
    (active: boolean) => {
      webVip.current = active;
      callWeb(`lpNative.setVip(${active})`);
    },
    [callWeb],
  );

  // Ask the store whether this account has an active VIP subscription.
  const refreshVip = useCallback(async () => {
    if (!iapReady.current || TESTER_PREVIEW) return;
    try {
      const subs = await getActiveSubscriptions([VIP_SKU]);
      pushVip(subs.some((s) => s.productId === VIP_SKU && s.isActive));
    } catch {
      // Store unreachable: keep whatever the page already has.
    }
  }, [pushVip]);

  // One place that unlocks VIP, whichever way the purchase result arrives.
  const completePurchase = useCallback(
    async (purchase: Purchase) => {
      if (purchase.productId !== VIP_SKU) return;
      const key = purchase.transactionId ?? purchase.id ?? '';
      if (key && handledTx.current.has(key)) return;
      if (key) handledTx.current.add(key);
      try {
        await finishTransaction({ purchase, isConsumable: false });
      } catch {
        // Already finished/acknowledged.
      }
      pending.current = false;
      webVip.current = true;
      webTrial.current = 0;
      callWeb('lpNative.setTrial(0)');
      callWeb('lpNative.purchaseDone(true)');
    },
    [callWeb],
  );

  // If neither the listener nor the call reported back, ask the store directly.
  const settlePending = useCallback(async () => {
    if (!pending.current) return;
    try {
      const subs = await getActiveSubscriptions([VIP_SKU]);
      if (!pending.current) return;
      pending.current = false;
      if (subs.some((s) => s.productId === VIP_SKU && s.isActive)) {
        webVip.current = true;
        callWeb('lpNative.purchaseDone(true)');
      } else {
        callWeb('lpNative.purchaseDone(false)');
      }
    } catch {
      pending.current = false;
      callWeb('lpNative.purchaseDone(false,t().buyFailed)');
    }
  }, [callWeb]);

  useEffect(() => {
    if (TESTER_PREVIEW) return;
    const onPurchase = purchaseUpdatedListener((purchase: Purchase) => {
      completePurchase(purchase);
    });
    const onError = purchaseErrorListener((err) => {
      if (!pending.current) return;
      pending.current = false;
      const code = String(err.code ?? '');
      const cancelled = code.toLowerCase().includes('cancel');
      callWeb(
        cancelled
          ? 'lpNative.purchaseDone(false)'
          : `lpNative.purchaseDone(false,t().buyFailed+${JSON.stringify(code ? ` (${code})` : '')})`,
      );
    });
    (async () => {
      try {
        await initConnection();
        iapReady.current = true;
        const products = await fetchProducts({ skus: [VIP_SKU], type: 'subs' });
        const p = (products ?? [])[0] ?? null;
        vipProduct.current = p as Product | ProductSubscription | null;
        if (p?.displayPrice) {
          webPrice.current = p.displayPrice;
          callWeb(`lpNative.setPrice(${JSON.stringify(p.displayPrice)})`);
        }
        // Free trial: Google only lists offers this account can still use;
        // Apple lists it always, so ask StoreKit whether this Apple ID is eligible.
        // Some StoreKit builds report the intro offer only in the introductoryPrice*IOS fields.
        let trial = trialOffer(p);
        const ip = p as {
          introductoryPricePaymentModeIOS?: string;
          introductoryPriceSubscriptionPeriodIOS?: string | null;
          introductoryPriceNumberOfPeriodsIOS?: string | null;
        } | null;
        if (!trial && Platform.OS === 'ios' && ip?.introductoryPricePaymentModeIOS === 'free-trial') {
          const unit = ip.introductoryPriceSubscriptionPeriodIOS ?? 'week';
          trial = {
            id: 'intro',
            displayPrice: '0',
            price: 0,
            type: 'introductory',
            paymentMode: 'free-trial',
            period: { unit: unit === 'empty' ? 'unknown' : unit, value: 1 },
            periodCount: Number(ip.introductoryPriceNumberOfPeriodsIOS ?? '1') || 1,
          } as SubscriptionOffer;
        }
        let eligible = !!trial;
        if (trial && Platform.OS === 'ios') {
          const group = (p as { subscriptionGroupIdIOS?: string | null }).subscriptionGroupIdIOS;
          eligible = group ? await isEligibleForIntroOfferIOS(group).catch(() => false) : false;
        }
        webTrial.current = trial && eligible ? offerDays(trial) : 0;
        callWeb(`lpNative.setTrial(${webTrial.current})`);
        await refreshVip();
      } catch {
        // Billing not available on this device.
      }
    })();
    const appState = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      if (pending.current) setTimeout(settlePending, 2500);
      else refreshVip();
    });
    return () => {
      onPurchase.remove();
      onError.remove();
      appState.remove();
    };
  }, [callWeb, completePurchase, refreshVip, settlePending]);

  const buyVip = useCallback(async () => {
    if (!iapReady.current) {
      callWeb('lpNative.purchaseDone(false,t().buyFailed)');
      return;
    }
    try {
      const p = vipProduct.current as ProductSubscription | null;
      const offers = (p && 'subscriptionOffers' in p ? p.subscriptionOffers : null) ?? [];
      // Prefer the free-trial offer when the account still qualifies, else the plain monthly plan.
      const withToken = offers.filter((o) => !!o.offerTokenAndroid);
      const chosen = withToken.find((o) => o.paymentMode === 'free-trial') ?? withToken[0];
      const androidOffers = chosen ? [{ sku: VIP_SKU, offerToken: chosen.offerTokenAndroid as string }] : [];
      pending.current = true;
      const result = await requestPurchase({
        type: 'subs',
        request: {
          apple: { sku: VIP_SKU },
          google: { skus: [VIP_SKU], subscriptionOffers: androidOffers.length ? androidOffers : null },
        },
      });
      const list = Array.isArray(result) ? result : result ? [result] : [];
      const vip = list.find((x) => x.productId === VIP_SKU);
      if (vip) await completePurchase(vip);
      // Otherwise the listeners report back; as a safety net we check the store when the
      // app comes back to the front (after Apple's sheet closes) and again after a minute.
      setTimeout(settlePending, 60000);
    } catch (e) {
      if (!pending.current) return;
      pending.current = false;
      const code = String((e as { code?: string })?.code ?? '');
      const cancelled = code.toLowerCase().includes('cancel');
      callWeb(
        cancelled
          ? 'lpNative.purchaseDone(false)'
          : `lpNative.purchaseDone(false,t().buyFailed+${JSON.stringify(code ? ` (${code})` : '')})`,
      );
    }
  }, [callWeb, completePurchase, settlePending]);

  const restoreVip = useCallback(async () => {
    try {
      if (iapReady.current) await restorePurchases();
      const subs = iapReady.current ? await getActiveSubscriptions([VIP_SKU]) : [];
      const found = subs.some((s) => s.productId === VIP_SKU && s.isActive);
      webVip.current = found;
      callWeb(`lpNative.restoreDone(${found})`);
    } catch {
      callWeb('lpNative.restoreDone(false)');
    }
  }, [callWeb]);

  // Consent (UMP) first, then start the ads SDK.
  useEffect(() => {
    let cancelled = false;
    const g = initAds();
    if (!g) {
      if (adsError && process.env.EXPO_PUBLIC_DIAG === '1') Alert.alert('Ads library failed to load (please screenshot)', adsError);
      return;
    }
    (async () => {
      try {
        await g.AdsConsent.gatherConsent();
      } catch {
        // Consent form could not be shown; ads stay off unless allowed below.
      }
      try {
        const info = await g.AdsConsent.getConsentInfo();
        if (cancelled) return;
        setPrivacyRequired(
          info.privacyOptionsRequirementStatus === g.AdsConsentPrivacyOptionsRequirementStatus.REQUIRED,
        );
        if (info.canRequestAds) {
          await g.default().initialize();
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
    if (!G) return;
    const { AdEventType } = G;
    const ad = G.InterstitialAd.createForAdRequest(AD.interstitial);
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

  const showInterstitial = useCallback(() => {
    if (!adsReady || !interstitialLoaded.current || !interstitial.current) return;
    interstitial.current
      .show()
      .then(() => callWeb('lpNative.interstitialShown()'))
      .catch(() => loadInterstitial());
  }, [adsReady, callWeb, loadInterstitial]);

  const showRewarded = useCallback(() => {
    if (!adsReady) {
      callWeb('lpNative.rewardFailed()');
      return;
    }
    if (!G) {
      callWeb('lpNative.rewardFailed()');
      return;
    }
    const { AdEventType, RewardedAdEventType } = G;
    const ad = G.RewardedAd.createForAdRequest(AD.rewarded);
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
          if (webPrice.current) callWeb(`lpNative.setPrice(${JSON.stringify(webPrice.current)})`);
          if (webVip.current !== null) callWeb(`lpNative.setVip(${webVip.current})`);
          if (webTrial.current) callWeb(`lpNative.setTrial(${webTrial.current})`);
          break;
        case 'buy':
          buyVip();
          break;
        case 'restore':
          restoreVip();
          break;
        case 'manage':
          deepLinkToSubscriptions({ skuAndroid: VIP_SKU, packageNameAndroid: PACKAGE }).catch(() =>
            Linking.openURL(
              Platform.OS === 'ios'
                ? 'https://apps.apple.com/account/subscriptions'
                : `https://play.google.com/store/account/subscriptions?sku=${VIP_SKU}&package=${PACKAGE}`,
            ),
          );
          break;
        case 'interstitial':
          showInterstitial();
          break;
        case 'rewarded':
          showRewarded();
          break;
        case 'privacy':
          G?.AdsConsent.showPrivacyOptionsForm().catch(() => undefined);
          break;
        case 'screen':
          setScreen({ tab: msg.tab, vip: msg.vip });
          break;
      }
    },
    [buyVip, callWeb, privacyRequired, restoreVip, showInterstitial, showRewarded],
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
          // Takes no space until an ad has actually arrived, so the tab bar doesn't jump.
          <View style={bannerLoaded ? styles.banner : styles.bannerHidden}>
            {G && (
              <G.BannerAd
                unitId={AD.banner}
                size={G.BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
                onAdLoaded={() => setBannerLoaded(true)}
                onAdFailedToLoad={() => setBannerLoaded(false)}
              />
            )}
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
  bannerHidden: { height: 0, overflow: 'hidden' },
});
