import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../api.js';
import { useAuth } from '../hooks/useAuth.jsx';

export function ChatPanel({ matchId, messages, onRequireAuth }) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;

    setSending(true);
    setError('');
    try {
      await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        body: { text: clean },
      });
      setText('');
    } catch (err) {
      setError(
        err.status === 422
          ? `Blocked by moderation: ${err.message}`
          : err.status === 429
          ? err.message
          : err.message
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card" aria-label="Live fan chat">
      <div className="card-header">
        <h2 className="card-title">
          <MessageSquare size={16} color="var(--sky)" />
          Fan Chat
        </h2>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>5 msg / 10s · AI moderated</span>
      </div>

      <div className="card-body">
        {error && (
          <div className="alert alert-error" role="alert">
            <ShieldAlert size={15} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <div className="messages-scroll" ref={scrollRef} role="log" aria-live="polite">
          {messages.length === 0 ? (
            <div className="empty-state">
              Be the first to cheer in the stands! Keep banter respectful — abusive messages are auto-blocked.
            </div>
          ) : (
            messages.map((m) => {
              const mine = user && m.userId === user.id;
              return (
                <div key={m.id} className={`chat-bubble ${mine ? 'mine' : ''}`}>
                  <div className="chat-bubble-head">
                    <span className="chat-author">
                      {m.userName}
                      {m.userRole === 'admin' && (
                        <span className="badge badge-amber" style={{ marginLeft: 6, fontSize: 9 }}>ADMIN</span>
                      )}
                    </span>
                    <span className="chat-time">
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div>{m.text}</div>
                </div>
              );
            })
          )}
        </div>

        <form className="input-row" onSubmit={handleSend}>
          <input
            id="chat-input"
            type="text"
            className="text-input"
            placeholder={user ? 'Say something to the crowd…' : 'Sign in to join fan chat'}
            value={text}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            aria-label="Fan chat message"
          />
          <button
            id="chat-send-btn"
            type="submit"
            className="btn btn-primary"
            disabled={sending || (Boolean(user) && !text.trim())}
            aria-label="Send message"
          >
            <Send size={15} />
          </button>
        </form>
      </div>
    </section>
  );
}
