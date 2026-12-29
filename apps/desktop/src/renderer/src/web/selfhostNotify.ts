/**
 * System notifications on the page of the person's own server. The server has no screen to show one on, so every notice
 * comes to the page (`NotificationsService.notify`); while nobody is looking at it, the page shows it. Only where they are
 * allowed already: the desktop app's window on the server is, a browser once the person allowed this address; the page
 * never asks by itself.
 */
import type { EventPayload } from '@appubot/protocol';
import type { GatewayLike } from '../lib/gateway';

type Notice = EventPayload<'notification'>;

/** what the desktop app's window on the server gives the page: only a way to bring that window forward */
type DesktopWindow = Window & { botoloDesktop?: { show(): void } };

const inFront = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

/** What a notice in the window opens: its workflow, its group's room or its chat (one about none of them: just the window). */
async function openNotice(n: Notice): Promise<void> {
  if (n.workflowId) (await import('../features/workflows/openWorkflow')).openWorkflow(n.workflowId, n.workflowStep);
  else if (n.threadId || n.groupId) await (await import('../features/cloud/openOn')).openOnComputer('local', { threadId: n.threadId, groupId: n.groupId });
}

function show(n: Notice, open: (n: Notice) => unknown): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    // the tag: the same notice in another tab of this browser takes its place
    const shown = new Notification(n.title, { ...(n.body ? { body: n.body } : {}), tag: n.id });
    shown.onclick = () => {
      shown.close();
      window.focus();
      (window as DesktopWindow).botoloDesktop?.show();
      void open(n);
    };
  } catch { /* a phone's browser takes them from a service worker only */ }
}

/** Shows the server's notices as they come while the page is hidden or behind another window. */
export function watchNotices(client: Pick<GatewayLike, 'onAny'>, open: (n: Notice) => unknown = openNotice): () => void {
  return client.onAny((event, payload) => {
    if (event === 'notification' && !inFront()) show(payload as Notice, open);
  });
}
