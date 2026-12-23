import React from 'react';
import { ClipboardList, Radio } from 'lucide-react';

function chipClass(ball) {
  if (ball.isWicket) return 'ball-chip wicket';
  if (ball.extraType) return 'ball-chip extra';
  if (ball.runsBatter === 6) return 'ball-chip run-6';
  if (ball.runsBatter === 4) return 'ball-chip run-4';
  if (ball.runsBatter === 0) return 'ball-chip run-0';
  return 'ball-chip run-1';
}

export function Scoreboard({ match, scoreboard, onOpenScorecard, replayedCount }) {
  if (!scoreboard) {
    return (
      <section className="scoreboard-card" aria-busy="true" aria-label="Loading scoreboard">
        <div className="skeleton" style={{ width: '45%', marginBottom: 14 }} />
        <div className="skeleton" style={{ width: '60%', height: 42, marginBottom: 14 }} />
        <div className="skeleton" style={{ width: '100%', height: 54 }} />
      </section>
    );
  }

  const inn1 = scoreboard.innings?.[1];
  const isChase = scoreboard.currentInnings === 2;
  const isFinished = scoreboard.status === 'finished';

  return (
    <section className="scoreboard-card" aria-label="Live scoreboard">
      <div className="sb-top-row">
        <div className="sb-meta">
          <span className={`badge ${isFinished ? 'badge-emerald' : 'badge-live'}`}>
            <Radio size={11} aria-hidden="true" />
            {isFinished ? 'RESULT' : `INN ${scoreboard.currentInnings} LIVE`}
          </span>
          <span>{match?.venue || 'Wankhede Stadium, Mumbai'}</span>
          <span className="mono">Cycle #{scoreboard.cycle}</span>
        </div>

        <button
          id="open-scorecard-btn"
          type="button"
          className="btn btn-sm"
          onClick={onOpenScorecard}
        >
          <ClipboardList size={14} />
          Scorecard
        </button>
      </div>

      {replayedCount > 0 && (
        <div className="alert alert-info" role="status">
          Caught up cleanly — replayed {replayedCount} missed ball{replayedCount === 1 ? '' : 's'} in exact order.
        </div>
      )}

      {isChase && inn1 && (
        <div className="sb-prev-inn">
          1st Innings: <strong>{inn1.battingCode}</strong>{' '}
          <span className="mono">{inn1.runs}/{inn1.wickets} ({inn1.overs} ov)</span>
        </div>
      )}

      <div className="sb-hero">
        <div className="sb-team-row">
          <div className={`team-chip ${scoreboard.battingCode}`} aria-hidden="true">
            {scoreboard.battingCode}
          </div>
          <div className="sb-score-wrap" aria-live="polite" aria-atomic="true">
            <span className="sb-team-name">{scoreboard.battingTeam}</span>
            <div className="sb-score-line">
              <span className="sb-runs">
                {scoreboard.runs}/{scoreboard.wickets}
              </span>
              <span className="sb-overs">
                ({scoreboard.overs} / {scoreboard.oversPerInnings}.0 ov)
              </span>
            </div>
          </div>
        </div>

        <div className="sb-rates">
          <div className="rate-box">
            <div className="rate-label">CRR</div>
            <div className="rate-value">{scoreboard.runRate.toFixed(2)}</div>
          </div>
          {scoreboard.target != null && (
            <div className="rate-box">
              <div className="rate-label">Target</div>
              <div className="rate-value">{scoreboard.target}</div>
            </div>
          )}
          {scoreboard.requiredRunRate != null && !isFinished && (
            <div className="rate-box">
              <div className="rate-label">RRR</div>
              <div className="rate-value">{scoreboard.requiredRunRate.toFixed(2)}</div>
            </div>
          )}
        </div>
      </div>

      {isFinished && scoreboard.resultText ? (
        <div className="sb-chase-bar finished" role="status">
          <strong>{scoreboard.resultText}</strong> · Next demo match starts automatically in a few seconds.
        </div>
      ) : isChase && scoreboard.target != null ? (
        <div className="sb-chase-bar">
          {scoreboard.battingCode} need <strong className="mono">{scoreboard.runsNeeded}</strong> runs in{' '}
          <strong className="mono">{scoreboard.ballsRemaining}</strong> balls to win
        </div>
      ) : (
        <div className="sb-prev-inn">{match?.tossText || 'Live ball-by-ball commentary active'}</div>
      )}

      <div className="crease-grid">
        <div className="crease-box">
          {(scoreboard.activeBatters || []).map((b, idx) => (
            <div key={b.name} className="crease-row">
              <span className={`crease-name ${idx === 0 ? 'striker' : ''}`}>
                {b.name}{idx === 0 ? ' *' : ''}
              </span>
              <span className="crease-stat">
                {b.runs} ({b.balls})
                <span className="crease-sub">SR {b.strikeRate ?? 0}</span>
              </span>
            </div>
          ))}
        </div>

        {scoreboard.activeBowler && (
          <div className="crease-box">
            <div className="crease-row">
              <span className="crease-name">{scoreboard.activeBowler.name}</span>
              <span className="crease-stat">
                {scoreboard.activeBowler.wickets}/{scoreboard.activeBowler.runs}
                <span className="crease-sub">({scoreboard.activeBowler.overs} ov)</span>
              </span>
            </div>
            <div className="crease-row">
              <span className="crease-name" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                4s: {scoreboard.fours} · 6s: {scoreboard.sixes} · Extras: {scoreboard.extras?.total || 0}
              </span>
              <span className="crease-stat" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                Econ {scoreboard.activeBowler.economy ?? 0}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="this-over-row">
        <span className="this-over-label">Over {scoreboard.currentOverNumber}</span>
        <div className="ball-strip" aria-label={`Deliveries in over ${scoreboard.currentOverNumber}`}>
          {(scoreboard.currentOverBalls || []).length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Waiting for first ball…</span>
          ) : (
            scoreboard.currentOverBalls.map((b) => (
              <span key={b.seq} className={chipClass(b)} title={`Seq #${b.seq}`}>
                {b.label}
              </span>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
