module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // expo-router/babel was removed: it is deprecated in SDK 56 and its
    // functionality is included in babel-preset-expo.
  };
};
