/**
 * Configurazione ufficiale Capacitor per le build mobile iOS (App Store) e Android (Google Play).
 *
 * Comandi rapidi da eseguire sul tuo Mac/PC dopo `npm install` e `npm run build`:
 *   npm install @capacitor/core @capacitor/cli @capacitor/ios @capacitor/android
 *   npx cap add ios
 *   npx cap add android
 *   npx cap sync
 *
 * Poi copia `mobile/ios/PrivacyInfo.xcprivacy` dentro `ios/App/App/PrivacyInfo.xcprivacy`
 * e aggiungi in `ios/App/App/Info.plist` le chiavi `NSCameraUsageDescription`,
 * `NSPhotoLibraryUsageDescription` e `NSMicrophoneUsageDescription`.
 */
const config = {
  appId: "app.sforbiciasmart.gestionale",
  appName: "SforbiciaSmart",
  webDir: "dist",
  bundledWebRuntime: false,
  server: {
    androidScheme: "https",
    iosScheme: "capacitor",
    cleartext: false,
    allowNavigation: [
      "sforbiciasmart.app",
      "*.sforbiciasmart.app",
      "*.firebaseapp.com",
      "*.googleapis.com",
      "accounts.google.com",
      "appleid.apple.com",
    ],
  },
  ios: {
    contentInset: "automatic",
    allowsLinkPreview: false,
    preferredContentMode: "mobile",
    backgroundColor: "#ffffff",
    zoomEnabled: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: "#ffffff",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: "#1a3a8f",
      showSpinner: false,
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: "#ffffff",
    },
    Keyboard: {
      resize: "body",
      resizeOnFullScreen: true,
    },
  },
};

export default config;
