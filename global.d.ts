declare module '*.png' {
  const value: import('react-native').ImageSourcePropType;
  export default value;
}
declare module '*.jpg' {
  const value: import('react-native').ImageSourcePropType;
  export default value;
}
declare module '*.jpeg' {
  const value: import('react-native').ImageSourcePropType;
  export default value;
}
declare module '*.webp' {
  const value: import('react-native').ImageSourcePropType;
  export default value;
}
declare module '*.gif' {
  const value: import('react-native').ImageSourcePropType;
  export default value;
}
declare module '*.svg' {
  const value: any;
  export default value;
}

/// <reference types="expo/types" />

// Ambient environment variables (Expo public vars are inlined at build time)
declare const process: {
  env: Record<string, string | undefined>;
};
