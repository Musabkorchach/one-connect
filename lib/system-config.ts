import { isProductionFrontendOrigin } from "@/lib/production-origins.mjs";

export const PI_NETWORK_CONFIG = {
  get PRODUCTION_REVIEW() {
    return process.env.NEXT_PUBLIC_ONECONNECT_DEPLOYMENT === "production-review" ||
      (typeof window !== "undefined" && isProductionFrontendOrigin(window.location.origin));
  },
  get EXTERNAL_EMAIL_ENABLED() {
    return !this.PRODUCTION_REVIEW || process.env.NEXT_PUBLIC_ONECONNECT_PRODUCTION_EXTERNAL_EMAIL === "1";
  },
  SDK_URL: "https://sdk.minepi.com/pi-sdk.js",
  SDK_LITE_URL: "https://pi-apps.github.io/pi-sdk-lite/build/production/sdklite.js",
  BACKEND_URL: "https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com",
  SANDBOX: false,
} as const;
