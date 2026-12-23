import React from 'react';
import { Trophy } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';

export function LeaderboardPanel({ leaderboard }) {
  const { user } = useAuth();

  return (
    <section className="card" aria-label="Prediction leaderboard">
      <div className="card-header">
        <h2 className="card-title">
          <Trophy size={16} color="var(--amber)" />
          Live Leaderboard
        </h2>
        <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          {leaderboard?.length || 0} fans
        </span>
      </div>

      <div className="card-body">
        {!leaderboard || leaderboard.length === 0 ? (
          <div className="empty-state">
            No predictions scored yet. Lock in a pick before the next over starts to climb the board!
          </div>
        ) : (
          <div>
            {leaderboard.map((entry) => {
              const isMe = user && user.id === entry.userId;
              return (
                <div key={entry.userId} className={`lb-row ${isMe ? 'is-me' : ''}`}>
                  <div className={`lb-rank ${entry.rank <= 3 ? `rank-${entry.rank}` : ''}`}>
                    {entry.rank}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {entry.name} {isMe ? '(You)' : ''}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {entry.exactHits} exact · {entry.closeHits} close · {entry.totalScored} scored
                    </div>
                  </div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: 15, color: 'var(--emerald)' }}>
                    {entry.points} <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>pts</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
