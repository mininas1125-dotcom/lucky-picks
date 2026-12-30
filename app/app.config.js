// Normal builds use app.json as is. The "noads" diagnostic build (LP_NO_ADS=1)
// leaves out the Google Mobile Ads plugin.
module.exports = ({ config }) => {
  if (process.env.LP_NO_ADS === '1') {
    config.plugins = (config.plugins || []).filter((p) => (Array.isArray(p) ? p[0] : p) !== 'react-native-google-mobile-ads');
  }
  if (process.env.EXPO_PUBLIC_DIAG === '1') {
    config.plugins = [...(config.plugins || []), './plugins/withCrashCatcher'];
  }
  return config;
};
