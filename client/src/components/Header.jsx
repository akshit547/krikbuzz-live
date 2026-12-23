import React from 'react';
import { Bell, BellOff, LogOut, Shield, User } from 'lucide-react';

export function Header({
  connState,
  lastSeq,
  user,
  pushEnabled,
  pushBusy,
  onTogglePush,
  onOpenAuth,
  onLogout,
  onOpenAdmin,
}) {
  const connLabel =
    connState === 'live'
      ? 'LIVE'
      : connState === 'replaying'
      ? 'REPLAYING'
      : connState === 'connecting'
      ? 'CONNECTING'
      : 'OFFLINE';

  return (
    <header className="top-header">
      <div className="brand-group">
        <img src="/icon.svg" alt="" className="brand-mark" aria-hidden="true" />
        <div className="brand-text">
          <h1 className="brand-name">Krikbuzz Live</h1>
          <span className="brand-sub">Real-time Match Centre</span>
        </div>
      </div>

      <div className="header-actions">
        <div
          className={`conn-pill ${connState}`}
          role="status"
          aria-live="polite"
          title={`WebSocket status: ${connLabel} (last seq ${lastSeq})`}
        >
          <span className="status-dot" aria-hidden="true" />
          <span>{connLabel}</span>
          {lastSeq > 0 && <span className="mono" style={{ opacity: 0.78 }}>#{lastSeq}</span>}
        </div>

        <button
          id="push-toggle-btn"
          type="button"
          className={`icon-btn ${pushEnabled ? 'active' : ''}`}
          onClick={onTogglePush}
          disabled={pushBusy}
          aria-label={pushEnabled ? 'Disable wicket push notifications' : 'Enable wicket push notifications'}
          title={pushEnabled ? 'Wicket alerts ON' : 'Enable wicket alerts'}
        >
          {pushEnabled ? <Bell size={17} /> : <BellOff size={17} />}
        </button>

        {user?.role === 'admin' && (
          <button
            id="admin-panel-btn"
            type="button"
            className="btn btn-sm"
            onClick={onOpenAdmin}
            aria-label="Open admin simulator controls"
          >
            <Shield size={14} />
            <span className="desktop-only">Admin</span>
          </button>
        )}

        {user ? (
          <button
            id="logout-btn"
            type="button"
            className="btn btn-sm"
            onClick={onLogout}
            title={`Signed in as ${user.name} (${user.role}) — click to sign out`}
          >
            <User size={14} />
            <span className="desktop-only">{user.name.split(' ')[0]}</span>
            <LogOut size={13} />
          </button>
        ) : (
          <button id="open-auth-btn" type="button" className="btn btn-primary btn-sm" onClick={onOpenAuth}>
            Sign in
          </button>
        )}
      </div>
    </header>
  );
}
