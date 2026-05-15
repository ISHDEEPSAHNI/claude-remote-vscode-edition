/**
 * F8 — iOS install banner detection logic. Pure-function tests against
 * mocked navigator.userAgent / matchMedia / Notification.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { checkPushSupport, shouldShowIosInstallBanner } from './usePush';

const IOS_174_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IOS_163_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1';
const IOS_165_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';

function setAgent(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

function setStandalone(value: boolean) {
  // matchMedia('(display-mode: standalone)')
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('standalone') ? value : false,
      media: query,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {},
      onchange: null, dispatchEvent: () => false,
    }),
  });
  Object.defineProperty(window.navigator, 'standalone', { value, configurable: true });
}

function setNotificationPermission(p: 'default' | 'granted' | 'denied' | null) {
  if (p === null) {
    delete (window as unknown as { Notification?: unknown }).Notification;
    return;
  }
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission: p, requestPermission: async () => p },
  });
}

beforeEach(() => {
  setStandalone(false);
  setNotificationPermission('default');
  // Ensure SW + PushManager are present so checkPushSupport doesn't short-circuit
  Object.defineProperty(window.navigator, 'serviceWorker', { configurable: true, value: {} });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: function () {} });
});

afterEach(() => {
  setAgent(DESKTOP_CHROME);
});

describe('checkPushSupport', () => {
  it('reports iOS 17.4 Safari, not installed → state default + iOS flags set', () => {
    setAgent(IOS_174_SAFARI);
    const s = checkPushSupport();
    expect(s.state).toBe('default');
    expect(s.iosInstalled).toBe(false);
    expect(s.iosVersionSupported).toBe(true);
  });

  it('reports iOS 16.5 Safari → iosVersionSupported true (>=16.4 boundary)', () => {
    setAgent(IOS_165_SAFARI);
    const s = checkPushSupport();
    expect(s.iosVersionSupported).toBe(true);
  });

  it('reports iOS 16.3 Safari → iosVersionSupported false (just below 16.4)', () => {
    setAgent(IOS_163_SAFARI);
    const s = checkPushSupport();
    expect(s.iosVersionSupported).toBe(false);
  });

  it('reports iOS installed as standalone → iosInstalled true', () => {
    setAgent(IOS_174_SAFARI);
    setStandalone(true);
    const s = checkPushSupport();
    expect(s.iosInstalled).toBe(true);
  });

  it('returns null iosInstalled / iosVersionSupported for non-iOS browsers', () => {
    setAgent(DESKTOP_CHROME);
    expect(checkPushSupport().iosInstalled).toBeNull();
    expect(checkPushSupport().iosVersionSupported).toBeNull();
  });

  it('reports unsupported when serviceWorker is missing', () => {
    setAgent(DESKTOP_CHROME);
    delete (window.navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
    expect(checkPushSupport().state).toBe('unsupported');
  });

  it('reports unsupported when Notification API is missing', () => {
    setAgent(DESKTOP_CHROME);
    setNotificationPermission(null);
    expect(checkPushSupport().state).toBe('unsupported');
  });

  it('reports granted/denied as the current Notification.permission', () => {
    setAgent(DESKTOP_CHROME);
    setNotificationPermission('granted');
    expect(checkPushSupport().state).toBe('granted');
    setNotificationPermission('denied');
    expect(checkPushSupport().state).toBe('denied');
  });
});

describe('shouldShowIosInstallBanner', () => {
  it('iOS 17.4 not-installed → show banner (prompt to install)', () => {
    setAgent(IOS_174_SAFARI);
    setStandalone(false);
    expect(shouldShowIosInstallBanner()).toBe(true);
  });

  it('iOS 17.4 installed → no banner', () => {
    setAgent(IOS_174_SAFARI);
    setStandalone(true);
    expect(shouldShowIosInstallBanner()).toBe(false);
  });

  it('iOS 16.3 (too old) → show banner explaining 16.4+ required', () => {
    setAgent(IOS_163_SAFARI);
    setStandalone(false);
    expect(shouldShowIosInstallBanner()).toBe(true);
  });

  it('Desktop Chrome → no banner (not iOS)', () => {
    setAgent(DESKTOP_CHROME);
    expect(shouldShowIosInstallBanner()).toBe(false);
  });

  it('Android Chrome → no banner (not iOS)', () => {
    setAgent(ANDROID_CHROME);
    expect(shouldShowIosInstallBanner()).toBe(false);
  });
});
