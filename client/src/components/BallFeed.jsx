import React from 'react';
import { Activity, Sparkles } from 'lucide-react';

function ballChipStyle(ball) {
  if (ball.isWicket) return 'ball-chip wicket';
  if (ball.extraType) return 'ball-chip extra';
  if (ball.runsBatter === 6) return 'ball-chip run-6';
  if (ball.runsBatter === 4) return 'ball-chip run-4';
  if (ball.runsBatter === 0) return 'ball-chip run-0';
  return 'ball-chip run-1';
}

export function BallFeed({ balls, loading }) {
  const ordered = [...(balls || [])].reverse();

  return (
    <section className="card" aria-label="Ball-by-ball commentary feed">
      <div className="card-header">
        <h2 className="card-title">
          <Activity size={16} color="var(--emerald)" />
          Ball-by-Ball Commentary
        </h2>
        <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          {ordered.length} deliveries
        </span>
      </div>

      {loading ? (
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton" style={{ height: 42 }} />
          ))}
        </div>
      ) : ordered.length === 0 ? (
        <div className="empty-state">
          Waiting for the opening delivery of this innings. Every ball appears here in real time.
        </div>
      ) : (
        <div className="feed-list" role="log" aria-live="polite">
          {ordered.map((ball) => (
            <article
              key={ball.seq}
              className={`feed-item ${ball._isNew ? 'new-ball' : ''}`}
            >
              <div className="feed-left">
                <span className={ballChipStyle(ball)}>{ball.label}</span>
                <span className="feed-over">
                  {ball.over - 1}.{ball.ballInOver}
                </span>
              </div>
              <div className="feed-content">
                <p className="feed-commentary">{ball.commentary}</p>
                <div className="feed-meta">
                  <span>{ball.bowler} to {ball.batter}</span>
                  <span className="mono">seq #{ball.seq}</span>
                  {ball.aiGenerated && (
                    <span className="badge badge-sky">
                      <Sparkles size={10} /> AI
                    </span>
                  )}
                  {ball.replay && (
                    <span className="badge badge-amber">Replayed</span>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
