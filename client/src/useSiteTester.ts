import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, PageRecord, RunInfo, ServerMessage } from '../../shared/types';

const IDLE: RunInfo = {
  status: 'idle',
  skipped: { duplicate: 0, external: 0, download: 0, depth: 0, limit: 0 },
};

export function useSiteTester() {
  const [connected, setConnected] = useState(false);
  const [run, setRun] = useState<RunInfo>(IDLE);
  const [pages, setPages] = useState<PageRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);

  useEffect(() => {
    let disposed = false;
    let retry: number | undefined;

    const connect = () => {
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${scheme}://${location.host}/ws`);
      socket.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!disposed) retry = window.setTimeout(connect, 1000);
      };
      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data) as ServerMessage;
        switch (msg.type) {
          case 'snapshot':
            setRun(msg.run);
            setPages(msg.pages);
            setError(null);
            break;
          case 'run':
            setRun(msg.run);
            break;
          case 'page':
            setPages((prev) => {
              const i = prev.findIndex((p) => p.id === msg.page.id);
              if (i === -1) return [...prev, msg.page];
              const next = prev.slice();
              next[i] = msg.page;
              return next;
            });
            break;
          case 'pageRemoved':
            setPages((prev) => prev.filter((p) => p.id !== msg.id));
            break;
          case 'error':
            setError(msg.message);
            break;
        }
      };
    };
    connect();

    return () => {
      disposed = true;
      window.clearTimeout(retry);
      socket.current?.close();
    };
  }, []);

  const send = useCallback((msg: ClientMessage) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(msg));
  }, []);

  const start = useCallback(
    (url: string, maxPages: number, maxDepth: number) => {
      setError(null);
      send({ type: 'start', url, maxPages, maxDepth });
    },
    [send],
  );
  const stop = useCallback(() => send({ type: 'stop' }), [send]);

  return { connected, run, pages, error, start, stop };
}
