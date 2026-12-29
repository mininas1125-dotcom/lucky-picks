import { registerRootComponent } from 'expo';
import { Alert } from 'react-native';

import App from './App';

// Diagnostic builds (EXPO_PUBLIC_DIAG=1) show JavaScript errors on screen instead of
// closing the app, so a tester can send a screenshot of the exact problem.
if (process.env.EXPO_PUBLIC_DIAG === '1') {
  const EU = (globalThis as { ErrorUtils?: { setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void } }).ErrorUtils;
  EU?.setGlobalHandler((e, fatal) => {
    const err = e instanceof Error ? `${e.name}: ${e.message}\n\n${(e.stack || '').split('\n').slice(0, 8).join('\n')}` : String(e);
    Alert.alert(fatal ? 'Start-up error (please screenshot)' : 'Error (please screenshot)', err);
  });
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
registerRootComponent(App);
