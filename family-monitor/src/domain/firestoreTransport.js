/**
 * Pure Firestore transport selection and resume-reset predicates.
 *
 * No browser globals are required to import this module: `browserEnvironment()` guards the
 * `navigator` reads, and every other export takes plain inputs so the JSC/Node test runner can
 * execute it unchanged. `web/src/firebase.js` consumes these values when it initialises Firestore;
 * the browser lifecycle wiring lives in `web/src/main.js`.
 */

/** Hidden-duration threshold above which a visible resume resets the Firestore connection. */
export const FIRESTORE_RESUME_RESET_HIDDEN_MILLIS = 60000;

const IOS_USER_AGENT = /iPhone|iPad|iPod/;
const APPLE_WEBKIT_USER_AGENT = /AppleWebKit\//;
const NON_WEBKIT_USER_AGENT = /Chrome|Chromium|CriOS|FxiOS|EdgiOS|Edg|OPR|Firefox/;

/**
 * True for iOS/iPadOS (every iOS browser is WebKit by platform policy) and for AppleWebKit
 * browsers without a Chromium/Gecko browser token (desktop Safari and desktop WKWebView).
 */
export function isWebKitEnvironment({
  userAgent = "",
  platform = "",
  maxTouchPoints = 0,
} = {}) {
  const ua = typeof userAgent === "string" ? userAgent : "";
  const platformName = typeof platform === "string" ? platform : "";
  const touchPoints =
    typeof maxTouchPoints === "number" && Number.isFinite(maxTouchPoints) ? maxTouchPoints : 0;
  if (IOS_USER_AGENT.test(ua)) return true;
  if (platformName === "MacIntel" && touchPoints > 1) return true;
  return APPLE_WEBKIT_USER_AGENT.test(ua) && !NON_WEBKIT_USER_AGENT.test(ua);
}

/**
 * The three `navigator` fields the transport selector reads. Missing fields become `""`/`0`, so
 * this never throws in a runner without `navigator`.
 */
export function browserEnvironment() {
  if (typeof navigator === "undefined" || navigator === null) {
    return { userAgent: "", platform: "", maxTouchPoints: 0 };
  }
  return {
    userAgent: typeof navigator.userAgent === "string" ? navigator.userAgent : "",
    platform: typeof navigator.platform === "string" ? navigator.platform : "",
    maxTouchPoints:
      typeof navigator.maxTouchPoints === "number" && Number.isFinite(navigator.maxTouchPoints)
        ? navigator.maxTouchPoints
        : 0,
  };
}

/**
 * WebKit/iOS clients are forced onto XHR long polling so Safari's fetch-stream completion
 * buffering (firebase-js-sdk #9789 / WebKit 322545) cannot hold a one-shot read past its deadline.
 * Every other browser returns an empty settings object and keeps the SDK streaming defaults.
 */
export function firestoreTransportSettings(environment) {
  if (!isWebKitEnvironment(environment)) return {};
  return { experimentalForceLongPolling: true, useFetchStreams: false };
}

/** True when a visible transition followed a hide of at least the bounded resume threshold. */
export function shouldResetConnectionAfterHide(hiddenForMillis) {
  return (
    typeof hiddenForMillis === "number" &&
    Number.isFinite(hiddenForMillis) &&
    hiddenForMillis >= FIRESTORE_RESUME_RESET_HIDDEN_MILLIS
  );
}
