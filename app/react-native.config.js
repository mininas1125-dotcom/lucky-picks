// In the "noads" diagnostic build, don't link the Google Mobile Ads native module.
module.exports = {
  dependencies:
    process.env.LP_NO_ADS === '1'
      ? { 'react-native-google-mobile-ads': { platforms: { android: null, ios: null } } }
      : {},
};
