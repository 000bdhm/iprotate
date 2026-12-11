import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Api } from './types';
import { mock } from './mock';

declare global {
  interface Window {
    /** Injected by the iOS shell (WKWebView) before the bundle runs. */
    iprotate?: Api;
  }
}

/**
 * On a phone this talks to the native engine; in a desktop browser it uses a mock.
 * The iOS shell injects `window.iprotate`; Capacitor provides it on Android.
 */
export const api: Api = window.iprotate ?? (Capacitor.isNativePlatform() ? registerPlugin<Api>('IpRotate') : mock);
export const isNative = api !== mock;
