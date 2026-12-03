self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = { title: 'AirDial', body: 'New notification', kind: 'new_message', data: {} };
  try {
    payload = event.data.json();
  } catch {
    payload.body = event.data.text();
  }

  const isCall = payload.kind === 'incoming_call';
  const options = {
    body: payload.body,
    tag: isCall
      ? `call-${payload.data?.callId || 'active'}`
      : `msg-${payload.data?.messageId || Date.now()}`,
    renotify: true,
    requireInteraction: isCall,
    vibrate: isCall ? [300, 150, 300, 150, 300] : [120],
    data: { ...payload.data, kind: payload.kind },
    actions: isCall
      ? [
          { action: 'accept', title: 'Accept Call' },
          { action: 'reject', title: 'Reject' },
        ]
      : [{ action: 'open', title: 'Open Chat' }],
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const action = event.action || (data.kind === 'incoming_call' ? 'accept' : 'open');

  let targetUrl = '/';
  if (data.kind === 'incoming_call' && data.callId) {
    const params = new URLSearchParams({
      pushAction: action,
      callId: data.callId,
      callerVmnId: data.callerVmnId || '',
      callerName: data.callerName || data.callerVmnId || 'Caller',
      callType: data.callType || 'audio',
    });
    targetUrl = `/?${params.toString()}`;
  } else if (data.senderVmnId) {
    targetUrl = `/?openChat=${encodeURIComponent(data.senderVmnId)}`;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.postMessage({ type: 'VMN_PUSH_ACTION', action, data });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
