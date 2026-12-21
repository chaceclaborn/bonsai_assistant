import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.chaceclaborn.bonsai",
  appName: "Bonsai",
  webDir: "out",

  // ⚠️ Never set `server.url`. Pointing the webview at a remote origin turns
  // the app into a website wrapper, which Apple rejects under Guideline 4.2.
  // The bundle must be the static export in `out/`.

  plugins: {
    CapacitorHttp: {
      // MANDATORY. Without it, cross-origin fetches to the API origin never
      // resolve inside WKWebView -- no error, no rejection, the app just sits
      // on loading skeletons forever. Enabling it routes fetch/XHR through
      // native URLSession, which also sidesteps webview CORS.
      enabled: true,
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },

  ios: {
    contentInset: "always",
  },
};

export default config;
