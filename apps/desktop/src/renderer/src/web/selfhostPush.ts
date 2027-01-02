/**
 * Self-hosted browser Web Push (VAPID) client helper.
 * Registers `/sw.js`, subscribes via PushManager with the server's public key, and syncs with `/door/push/*`.
 */
export function webPushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buf = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function registerSelfhostSw(): Promise<ServiceWorkerRegistration | null> {
  if (!webPushSupported()) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export async function isPushSubscribed(): Promise<boolean> {
  const reg = await registerSelfhostSw();
  if (!reg) return false;
  const sub = await reg.pushManager.getSubscription();
  return !!sub;
}

export async function enableWebPush(): Promise<{ ok: boolean; error?: string }> {
  if (!webPushSupported()) return { ok: false, error: 'Push notifications are not supported in this browser.' };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, error: 'Notification permission was denied.' };
  const reg = await registerSelfhostSw();
  if (!reg) return { ok: false, error: 'Could not register service worker.' };
  await navigator.serviceWorker.ready;
  const keyRes = await fetch('/door/push/key', { credentials: 'same-origin' });
  if (!keyRes.ok) return { ok: false, error: 'Could not fetch server push key.' };
  const { publicKey } = (await keyRes.json()) as { publicKey: string };
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  const saveRes = await fetch('/door/push/subscribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
  if (!saveRes.ok) return { ok: false, error: 'Could not save subscription on server.' };
  return { ok: true };
}

export async function disableWebPush(): Promise<void> {
  const reg = await registerSelfhostSw();
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => undefined);
  await fetch('/door/push/unsubscribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }).catch(() => undefined);
}

export async function sendTestWebPush(): Promise<boolean> {
  const res = await fetch('/door/push/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return res.ok;
}
