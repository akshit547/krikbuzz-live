import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, buildWsUrl, loadOfflineSnapshot, saveOfflineSnapshot } from '../api.js';

/**
 * Core real-time match hook:
 *  - Loads initial match state from REST (with automatic offline snapshot fallback)
 *  - Connects to /ws?matchId=demo&since=<lastSeq>
 *  - On reconnect, sends lastSeq so server replays every missed ball in strict order
 *  - Deduplicates balls by seq on client as a second safety layer
 *  - Persists latest scoreboard + recent balls to localStorage for offline PWA mode
 */
export function useMatchStream(matchId = 'demo') {
  const [match, setMatch] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chat, setChat] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connState, setConnState] = useState('connecting'); // connecting | replaying | live | offline
  const [lastSeq, setLastSeq] = useState(0);
  const [isOfflineData, setIsOfflineData] = useState(false);
  const [wicketEvent, setWicketEvent] = useState(null);
  const [replayedCount, setReplayedCount] = useState(0);

  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const retryAttemptRef = useRef(0);
  const unmountedRef = useRef(false);
  const wicketTimerRef = useRef(null);

  const persistSnapshot = useCallback(
    (nextMatch, nextScoreboard, nextBalls, nextSummaries, nextLeaderboard) => {
      if (!nextScoreboard) return;
      saveOfflineSnapshot(matchId, {
        match: nextMatch,
        scoreboard: nextScoreboard,
        balls: nextBalls.slice(-60),
        summaries: nextSummaries,
        leaderboard: nextLeaderboard,
      });
    },
    [matchId]
  );

  const loadSnapshot = useCallback(async () => {
    try {
      setError('');
      const data = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}`);
      if (unmountedRef.current) return data;

      setMatch(data.match);
      setScoreboard(data.scoreboard);
      const initialBalls = data.balls || [];
      setBalls(initialBalls);
      setSummaries(data.summaries || []);
      setLeaderboard(data.leaderboard || []);
      setChat(data.chat || []);
      setIsOfflineData(false);

      const seq = Number(data.scoreboard?.lastSeq || initialBalls[initialBalls.length - 1]?.seq || 0);
      lastSeqRef.current = seq;
      setLastSeq(seq);
      persistSnapshot(data.match, data.scoreboard, initialBalls, data.summaries || [], data.leaderboard || []);
      return data;
    } catch (err) {
      if (unmountedRef.current) return null;
      const cached = loadOfflineSnapshot(matchId);
      if (cached?.data) {
        setMatch(cached.data.match);
        setScoreboard(cached.data.scoreboard);
        setBalls(cached.data.balls || []);
        setSummaries(cached.data.summaries || []);
        setLeaderboard(cached.data.leaderboard || []);
        setIsOfflineData(true);
        const seq = Number(cached.data.scoreboard?.lastSeq || 0);
        lastSeqRef.current = seq;
        setLastSeq(seq);
        setConnState('offline');
      } else {
        setError(err.message || 'Unable to load match data.');
      }
      return null;
    } finally {
      if (!unmountedRef.current) setLoading(false);
    }
  }, [matchId, persistSnapshot]);

  const connectWs = useCallback(() => {
    if (unmountedRef.current) return;
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
    }

    const since = lastSeqRef.current;
    setConnState(since > 0 ? 'replaying' : 'connecting');

    let ws;
    try {
      ws = new WebSocket(buildWsUrl(matchId, since > 0 ? since : null));
    } catch {
      setConnState('offline');
      return;
    }
    wsRef.current = ws;
    let replayBatch = 0;

    ws.onopen = () => {
      retryAttemptRef.current = 0;
      setIsOfflineData(false);
      replayBatch = 0;
    };

    ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }

      if (msg.type === 'ball') {
        if (msg.seq <= lastSeqRef.current) return; // Client-side dedupe guard
        lastSeqRef.current = msg.seq;
        setLastSeq(msg.seq);
        if (msg.replay) replayBatch += 1;

        setBalls((prev) => {
          if (prev.some((b) => b.seq === msg.seq)) return prev;
          const next = [...prev, { ...msg, _isNew: !msg.replay }];
          return next.length > 80 ? next.slice(-80) : next;
        });

        if (msg.scoreboard) {
          setScoreboard(msg.scoreboard);
        }

        // Trigger wicket toast + optional browser Notification on live wickets
        if (msg.isWicket && !msg.replay) {
          setWicketEvent(msg);
          if (wicketTimerRef.current) clearTimeout(wicketTimerRef.current);
          wicketTimerRef.current = setTimeout(() => setWicketEvent(null), 5000);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && navigator.serviceWorker?.controller == null) {
            try {
              new Notification(`WICKET! ${msg.batter}`, {
                body: `${msg.commentary}`,
                icon: '/icon.svg',
              });
            } catch {
              // ignore
            }
          }
        }
      } else if (msg.type === 'replay_complete') {
        if (replayBatch > 0) {
          setReplayedCount(replayBatch);
          setTimeout(() => setReplayedCount(0), 3500);
        }
        setConnState('live');
      } else if (msg.type === 'commentary') {
        setBalls((prev) =>
          prev.map((b) =>
            b.seq === msg.seq
              ? { ...b, commentary: msg.commentary, aiGenerated: true }
              : b
          )
        );
      } else if (msg.type === 'chat') {
        setChat((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          const next = [...prev, msg];
          return next.length > 100 ? next.slice(-100) : next;
        });
      } else if (msg.type === 'leaderboard') {
        if (Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard);
        }
      } else if (msg.type === 'summary' && msg.summary) {
        setSummaries((prev) => {
          const filtered = prev.filter(
            (s) => !(s.cycle === msg.summary.cycle && s.innings === msg.summary.innings)
          );
          return [...filtered, msg.summary].sort((a, b) => a.innings - b.innings);
        });
      } else if (msg.type === 'match_reset') {
        setBalls([]);
        setSummaries([]);
        if (msg.scoreboard) setScoreboard(msg.scoreboard);
      }
    };

    ws.onclose = () => {
      if (unmountedRef.current) return;
      setConnState('offline');
      const delay = Math.min(8000, 600 * 2 ** retryAttemptRef.current);
      retryAttemptRef.current += 1;
      reconnectTimerRef.current = setTimeout(() => {
        connectWs();
      }, delay);
    };

    ws.onerror = () => {
      ws.close();
    };
  }, [matchId]);

  useEffect(() => {
    unmountedRef.current = false;
    loadSnapshot().then(() => {
      connectWs();
    });

    const handleOnline = () => {
      setIsOfflineData(false);
      connectWs();
    };
    const handleOffline = () => {
      setConnState('offline');
      setIsOfflineData(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      unmountedRef.current = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wicketTimerRef.current) clearTimeout(wicketTimerRef.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [matchId, loadSnapshot, connectWs]);

  useEffect(() => {
    if (!scoreboard || isOfflineData) return;
    persistSnapshot(match, scoreboard, balls, summaries, leaderboard);
  }, [match, scoreboard, balls, summaries, leaderboard, isOfflineData, persistSnapshot]);

  const forceReconnect = useCallback(() => {
    retryAttemptRef.current = 0;
    loadSnapshot().then(() => connectWs());
  }, [loadSnapshot, connectWs]);

  return {
    match,
    scoreboard,
    balls,
    summaries,
    leaderboard,
    setLeaderboard,
    chat,
    loading,
    error,
    connState,
    lastSeq,
    isOfflineData,
    wicketEvent,
    dismissWicket: () => setWicketEvent(null),
    replayedCount,
    forceReconnect,
  };
}
