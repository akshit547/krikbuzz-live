import React, { useEffect, useState } from 'react';
import { Activity, MessageSquare, RefreshCw, Sparkles, Target, Trophy, WifiOff } from 'lucide-react';
import { apiRequest } from './api.js';
import { useAuth } from './hooks/useAuth.jsx';
import { useMatchStream } from './hooks/useMatchStream.js';
import { Header } from './components/Header.jsx';
import { Scoreboard } from './components/Scoreboard.jsx';
import { InningsSummary } from './components/InningsSummary.jsx';
import { BallFeed } from './components/BallFeed.jsx';
import { PredictionsPanel } from './components/PredictionsPanel.jsx';
import { LeaderboardPanel } from './components/LeaderboardPanel.jsx';
import { ChatPanel } from './components/ChatPanel.jsx';
import { AskPanel } from './components/AskPanel.jsx';
import { ScorecardModal } from './components/ScorecardModal.jsx';
import { AdminPanel } from './components/AdminPanel.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { WicketToast } from './components/WicketToast.jsx';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

const MATCH_ID = 'demo';

export default function App() {
  const { user, logout } = useAuth();
  const stream = useMatchStream(MATCH_ID);

  // Desktop studio tab (right column) + Mobile view tab (bottom nav)
  const [studioTab, setStudioTab] = useState('predict');
  const [mobileTab, setMobileTab] = useState('feed');
  const [showAuth, setShowAuth] = useState(false);
  const [showScorecard, setShowScorecard] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [toastNotice, setToastNotice] = useState('');

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setPushEnabled(Boolean(sub)))
      .catch(() => {});
  }, []);

  const flashNotice = (msg) => {
    setToastNotice(msg);
    setTimeout(() => setToastNotice(''), 3500);
  };

  const handleTogglePush = async () => {
    if (!('Notification' in window)) {
      flashNotice('Notifications are not supported in this browser.');
      return;
    }
    setPushBusy(true);
    try {
      if (pushEnabled) {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          const sub = await reg.pushManager.getSubscription();
          if (sub) {
            await apiRequest('/api/push/unsubscribe', {
              method: 'DELETE',
              body: { endpoint: sub.endpoint },
            }).catch(() => {});
            await sub.unsubscribe();
          }
        }
        setPushEnabled(false);
        flashNotice('Wicket notifications disabled.');
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        flashNotice('Notification permission denied by browser.');
        return;
      }

      if ('serviceWorker' in navigator && 'PushManager' in window) {
        const keyRes = await apiRequest('/api/push/vapid-public-key');
        if (keyRes?.publicKey) {
          const reg = await navigator.serviceWorker.ready;
          const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(keyRes.publicKey),
          });
          await apiRequest('/api/push/subscribe', {
            method: 'POST',
            body: { subscription: sub.toJSON() },
          });
        }
      }
      setPushEnabled(true);
      flashNotice('Wicket push alerts enabled!');
    } catch {
      // Fallback: local Notification API still works while tab is open
      if (Notification.permission === 'granted') {
        setPushEnabled(true);
        flashNotice('In-browser wicket alerts enabled.');
      } else {
        flashNotice('Could not enable push alerts right now.');
      }
    } finally {
      setPushBusy(false);
    }
  };

  const renderStudioPanel = (tab) => {
    if (tab === 'predict') {
      return (
        <PredictionsPanel
          matchId={MATCH_ID}
          scoreboard={stream.scoreboard}
          onRequireAuth={() => setShowAuth(true)}
        />
      );
    }
    if (tab === 'chat') {
      return (
        <ChatPanel
          matchId={MATCH_ID}
          messages={stream.chat}
          onRequireAuth={() => setShowAuth(true)}
        />
      );
    }
    if (tab === 'ask') {
      return <AskPanel matchId={MATCH_ID} />;
    }
    return <LeaderboardPanel leaderboard={stream.leaderboard} />;
  };

  return (
    <div className="app-shell">
      <Header
        connState={stream.connState}
        lastSeq={stream.lastSeq}
        user={user}
        pushEnabled={pushEnabled}
        pushBusy={pushBusy}
        onTogglePush={handleTogglePush}
        onOpenAuth={() => setShowAuth(true)}
        onLogout={logout}
        onOpenAdmin={() => setShowAdmin(true)}
      />

      <WicketToast event={stream.wicketEvent} onDismiss={stream.dismissWicket} />

      <main className="main-container">
        {toastNotice && (
          <div className="alert alert-info" style={{ gridColumn: '1 / -1', marginBottom: 0 }} role="status">
            {toastNotice}
          </div>
        )}

        {(stream.isOfflineData || stream.connState === 'offline') && (
          <div className="offline-banner" role="status">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <WifiOff size={15} />
              {stream.isOfflineData
                ? 'Showing cached offline scorecard. Reconnecting to live feed…'
                : 'Connection dropped. Auto-reconnecting with zero-miss ball replay…'}
            </span>
            <button type="button" className="btn btn-sm" onClick={stream.forceReconnect}>
              <RefreshCw size={13} /> Retry
            </button>
          </div>
        )}

        {stream.error && !stream.scoreboard && (
          <div className="alert alert-error" style={{ gridColumn: '1 / -1' }} role="alert">
            {stream.error}
          </div>
        )}

        {/* Primary Column: Always-visible Scoreboard + Mobile-switched/Desktop Feed */}
        <div className="primary-column">
          <Scoreboard
            match={stream.match}
            scoreboard={stream.scoreboard}
            onOpenScorecard={() => setShowScorecard(true)}
            replayedCount={stream.replayedCount}
          />

          <InningsSummary summaries={stream.summaries} />

          <div className={mobileTab === 'feed' ? '' : 'mobile-hidden'}>
            <BallFeed balls={stream.balls} loading={stream.loading} />
          </div>

          {mobileTab !== 'feed' && (
            <div className="mobile-panel-only" style={{ display: 'block' }}>
              <style>{`@media (min-width: 1024px) { .mobile-panel-only { display: none !important; } }`}</style>
              {renderStudioPanel(mobileTab)}
            </div>
          )}
        </div>

        {/* Desktop Side Column: Tabbed Interactive Studio */}
        <aside className="side-column mobile-hidden" aria-label="Interactive match studio">
          <div className="studio-tabs" role="tablist" aria-label="Match features" style={{ marginBottom: 14 }}>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'predict'}
              className={`studio-tab ${studioTab === 'predict' ? 'active' : ''}`}
              onClick={() => setStudioTab('predict')}
            >
              <Target size={14} /> Predict
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'chat'}
              className={`studio-tab ${studioTab === 'chat' ? 'active' : ''}`}
              onClick={() => setStudioTab('chat')}
            >
              <MessageSquare size={14} /> Chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'ask'}
              className={`studio-tab ${studioTab === 'ask' ? 'active' : ''}`}
              onClick={() => setStudioTab('ask')}
            >
              <Sparkles size={14} /> Ask AI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioTab === 'board'}
              className={`studio-tab ${studioTab === 'board' ? 'active' : ''}`}
              onClick={() => setStudioTab('board')}
            >
              <Trophy size={14} /> Board
            </button>
          </div>

          {renderStudioPanel(studioTab)}
        </aside>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {[
          { id: 'feed', label: 'Feed', Icon: Activity },
          { id: 'predict', label: 'Predict', Icon: Target },
          { id: 'chat', label: 'Chat', Icon: MessageSquare },
          { id: 'ask', label: 'Ask AI', Icon: Sparkles },
          { id: 'board', label: 'Board', Icon: Trophy },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={`bottom-nav-btn ${mobileTab === id ? 'active' : ''}`}
            onClick={() => setMobileTab(id)}
            aria-current={mobileTab === id ? 'page' : undefined}
          >
            <Icon size={18} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}
      {showScorecard && (
        <ScorecardModal scoreboard={stream.scoreboard} onClose={() => setShowScorecard(false)} />
      )}
      {showAdmin && user?.role === 'admin' && (
        <AdminPanel matchId={MATCH_ID} onClose={() => setShowAdmin(false)} />
      )}
    </div>
  );
}
