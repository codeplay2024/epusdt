// Server-sent events over fetch, because EventSource cannot send the
// Authorization header the admin API requires.

import { auth } from './api.js';

// Calls onEvent(eventName, data) for each event and reconnects until stop()
// is called. Returns stop.
export function streamEvents(path, onEvent, { onError } = {}) {
  const controller = new AbortController();
  let retryMs = 5000;
  let stopped = false;

  async function connect() {
    while (!stopped) {
      try {
        const res = await fetch(path, {
          headers: { Accept: 'text/event-stream', Authorization: `Bearer ${auth.token}` },
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (res.status === 401) {
          auth.clear();
          window.dispatchEvent(new Event('auth:expired'));
          return;
        }
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        await readStream(res.body.getReader());
      } catch (error) {
        if (stopped) return;
        if (onError) onError(error);
      }
      if (!stopped) await new Promise((r) => setTimeout(r, retryMs));
    }
  }

  async function readStream(reader) {
    const decoder = new TextDecoder();
    let buffer = '';
    let event = 'message';
    let data = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (line === '') {
          if (data.length) dispatch(event, data.join('\n'));
          event = 'message';
          data = [];
        } else if (line.startsWith('event:')) {
          event = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''));
        } else if (line.startsWith('retry:')) {
          const ms = Number(line.slice(6).trim());
          if (ms > 0) retryMs = ms;
        }
      }
    }
  }

  function dispatch(event, raw) {
    let parsed = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* keep text */
    }
    onEvent(event, parsed);
  }

  connect();
  return () => {
    stopped = true;
    controller.abort();
  };
}
