/**
 * Push subscription client + permission rationale + iOS install detection.
 * Specs: 05P + feature-spec.md Stories 5.1, 5.2
 */

export type PushPermissionState = 'unsupported' | 'denied' | 'default' | 'granted';

export interface PushSupport {
  state: PushPermissionState;
  iosInstalled: boolean | null; // true if iOS PWA installed to home screen, false if iOS but not, null if not iOS
  iosVersionSupported: boolean | null; // true if >=16.4, false otherwise, null if not iOS
}

function detectIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as unknown as { MSStream?: unknown }).MSStream;
}

function detectIosVersion(): number | null {
  if (!detectIos()) return null;
  const match = navigator.userAgent.match(/OS (\d+)_(\d+)/);
  if (!match) return null;
  return parseFloat(`${match[1]}.${match[2]}`);
}

function isInstalledStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function checkPushSupport(): PushSupport {
  const iosVersion = detectIosVersion();
  const isIos = iosVersion !== null;
  const iosInstalled = isIos ? isInstalledStandalone() : null;
  const iosVersionSupported = isIos ? (iosVersion ?? 0) >= 16.4 : null;

  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { state: 'unsupported', iosInstalled, iosVersionSupported };
  }

  return {
    state: Notification.permission as PushPermissionState,
    iosInstalled,
    iosVersionSupported,
  };
}

/**
 * Returns whether to show the iOS install banner.
 */
export function shouldShowIosInstallBanner(): boolean {
  const support = checkPushSupport();
  if (support.iosInstalled === null) return false; // not iOS
  if (support.iosVersionSupported === false) return true; // iOS but too old — banner explains why
  return support.iosInstalled === false; // iOS 16.4+, not installed
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const arr = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) arr[i] = rawData.charCodeAt(i);
  return arr;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    console.log('[push] SW registered, scope:', reg.scope);
    return reg;
  } catch (err) {
    console.error('[push] SW registration failed:', err);
    return null;
  }
}

/**
 * Triggers the browser permission prompt and subscribes.
 * MUST be called from a user gesture (button click) — browsers block silent prompts.
 */
export async function enablePush(serverApiBase: string, sessionToken: string, vapidPublicKey: string): Promise<{ ok: true; endpoint: string } | { ok: false; reason: string }> {
  const support = checkPushSupport();
  if (support.state === 'unsupported') return { ok: false, reason: 'unsupported' };
  if (support.state === 'denied') return { ok: false, reason: 'denied' };

  const reg = await registerServiceWorker();
  if (!reg) return { ok: false, reason: 'sw-registration-failed' };

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      // TS 5.4 narrows ArrayBuffer types more strictly; cast through unknown
      // to satisfy applicationServerKey's BufferSource constraint.
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as unknown as BufferSource,
      });
    } catch (err) {
      console.error('[push] subscribe failed:', err);
      return { ok: false, reason: 'subscribe-failed' };
    }
  }

  // POST to server
  const res = await fetch(`${serverApiBase}/api/push/subscribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify({
      subscription: sub.toJSON(),
      is_ios_installed_pwa: support.iosInstalled === true,
    }),
  });
  if (!res.ok) {
    console.error('[push] server subscribe failed:', res.status);
    return { ok: false, reason: 'server-error' };
  }

  return { ok: true, endpoint: sub.endpoint };
}

export async function disablePush(serverApiBase: string, sessionToken: string): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await fetch(`${serverApiBase}/api/push/unsubscribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  });
  await sub.unsubscribe();
}
