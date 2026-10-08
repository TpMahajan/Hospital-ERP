import { useEffect, useRef, useState } from 'react';
import { Button, EmptyState } from '../design-system/components/index.js';
import { Icon } from '../design-system/Icon.jsx';
import { api } from '../lib/apiClient.js';
import { useApiGet } from '../lib/useApiGet.js';
import { useAuth } from '../features/auth/auth-context.js';
import { useRealtime, useRealtimeEvent } from './realtime.jsx';

const STATUS_TEXT = {
  idle: 'Live updates off',
  connecting: 'Connecting to live updates…',
  connected: 'Live updates on',
  disconnected: 'Live updates offline',
};

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

export { usePopover };

/**
 * The bell. Without `notification.read` it shows only what arrives live in this tab. With it, the inbox is the server's
 * (`/notifications`, the caller's own rows only) and a live signal simply triggers a refetch — so the badge is right after a
 * reload, on another device, and for notices that arrived while the tab was closed.
 */
export function NotificationCenter() {
  const {
    status,
    notifications: live,
    unread: liveUnread,
    markAllRead: markLiveRead,
  } = useRealtime();
  const { can } = useAuth();
  const { open, setOpen, ref } = usePopover();
  const inboxEnabled = can('notification.read');
  const inbox = useApiGet('/api/v1/notifications', { limit: 20 }, { enabled: inboxEnabled });
  useRealtimeEvent('notification.created', () => inboxEnabled && inbox.reload());

  const stored = inbox.data ?? [];
  const storedIds = new Set(stored.map((n) => n.id));
  const notifications = inboxEnabled
    ? [
        ...live
          .filter((n) => !storedIds.has(n.id) && !n.read)
          .map((n) => ({ ...n, message: n.message })),
        ...stored.map((n) => ({ id: n.id, title: n.title, message: n.body, read: n.read })),
      ]
    : live;
  const unread = inboxEnabled ? (inbox.meta?.unread ?? 0) : liveUnread;
  const markAllRead = async () => {
    markLiveRead();
    if (!inboxEnabled) return;
    try {
      await api.post('/api/v1/notifications/read-all');
    } finally {
      inbox.reload();
    }
  };

  return (
    <div className="popover" ref={ref}>
      <Button
        variant="ghost"
        icon
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      >
        <Icon name="bell" />
        {unread > 0 && <span className="bell-count">{unread > 9 ? '9+' : unread}</span>}
      </Button>
      {open && (
        <div className="popover__panel" role="region" aria-label="Notifications">
          <div className="popover__head">
            <strong>Notifications</strong>
            {unread > 0 && (
              <Button variant="ghost" size="sm" onClick={markAllRead}>
                Mark all read
              </Button>
            )}
          </div>
          {notifications.length === 0 ? (
            <EmptyState
              title="You’re all caught up"
              description="New notifications appear here in real time."
            />
          ) : (
            <ul className="notif-list">
              {notifications.map((n) => (
                <li key={n.id} className={n.read ? '' : 'notif--unread'}>
                  <strong>{n.title ?? 'Notification'}</strong>
                  {n.message && <span>{n.message}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="popover__foot" data-status={status}>
            <span className={`dot dot--${status}`} aria-hidden="true" />{' '}
            {STATUS_TEXT[status] ?? status}
          </p>
        </div>
      )}
    </div>
  );
}
