import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, GithubRunInfo, RepoReport, ServerMessage } from '../../shared/types';

const IDLE: GithubRunInfo = { status: 'idle', skippedForks: 0, skippedArchived: 0, authenticated: false };

/** Own connection to the same /ws endpoint. The server replays its current state on connect. */
export function useGithub() {
  const [connected, setConnected] = useState(false);
  const [run, setRun] = useState<GithubRunInfo>(IDLE);
  const [repos, setRepos] = useState<RepoReport[]>([]);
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
          case 'ghSnapshot': setRun(msg.run); setRepos(msg.repos); setError(null); break;
          case 'ghRun': setRun(msg.run); break;
          case 'ghRepo':
            setRepos((prev) => {
              const i = prev.findIndex((r) => r.fullName === msg.repo.fullName);
              if (i === -1) return [...prev, msg.repo];
              const next = prev.slice();
              next[i] = msg.repo;
              return next;
            });
            break;
          case 'ghError': setError(msg.message); break;
        }
      };
    };
    connect();
    return () => { disposed = true; window.clearTimeout(retry); socket.current?.close(); };
  }, []);

  const send = useCallback((msg: ClientMessage) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(msg));
  }, []);
  const start = useCallback((input: string, maxRepos: number, includeForks: boolean) => {
    setError(null);
    send({ type: 'ghStart', input, maxRepos, includeForks });
  }, [send]);
  const stop = useCallback(() => send({ type: 'ghStop' }), [send]);

  return { connected, run, repos, error, start, stop };
}
