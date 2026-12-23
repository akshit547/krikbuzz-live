import React, { useState } from 'react';
import { X } from 'lucide-react';

export function ScorecardModal({ scoreboard, onClose }) {
  const [innTab, setInnTab] = useState(scoreboard?.currentInnings || 1);
  if (!scoreboard) return null;

  const inn = scoreboard.innings?.[innTab] || scoreboard.innings?.[1];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Full match scorecard">
      <div className="modal-card wide">
        <div className="card-header">
          <h2 className="card-title">Full Scorecard</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close scorecard">
            <X size={16} />
          </button>
        </div>

        <div className="card-body">
          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            {[1, 2].map((num) => {
              const data = scoreboard.innings?.[num];
              return (
                <button
                  key={num}
                  type="button"
                  className={`btn btn-sm ${innTab === num ? 'btn-primary' : ''}`}
                  onClick={() => setInnTab(num)}
                >
                  Inn {num}: {data?.battingCode || `Team ${num}`}{' '}
                  <span className="mono">{data?.runs ?? 0}/{data?.wickets ?? 0}</span>
                </button>
              );
            })}
          </div>

          {!inn || (inn.batters.length === 0 && inn.bowlers.length === 0) ? (
            <div className="empty-state">Innings {innTab} has not started yet.</div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10, fontSize: 13 }}>
                <strong>{inn.battingCode} — {inn.runs}/{inn.wickets} ({inn.overs} ov)</strong>
                <span className="mono" style={{ color: 'var(--text-muted)' }}>
                  RR {inn.runRate.toFixed(2)} · Extras {inn.extras?.total || 0} (Wd {inn.extras?.wides || 0}, Nb {inn.extras?.noBalls || 0})
                </span>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table className="sc-table">
                  <thead>
                    <tr>
                      <th>Batter</th>
                      <th className="num">R</th>
                      <th className="num">B</th>
                      <th className="num">4s</th>
                      <th className="num">6s</th>
                      <th className="num">SR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inn.batters.map((b) => (
                      <tr key={b.name}>
                        <td className="batter-cell">
                          {b.name}
                          <span className="sc-dismissal">{b.dismissal}</span>
                        </td>
                        <td className="num" style={{ color: 'var(--text-primary)', fontWeight: 700 }}>{b.runs}</td>
                        <td className="num">{b.balls}</td>
                        <td className="num">{b.fours}</td>
                        <td className="num">{b.sixes}</td>
                        <td className="num">{b.strikeRate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3 style={{ fontSize: 13, margin: '18px 0 8px', color: 'var(--text-secondary)' }}>Bowling</h3>
              <div style={{ overflowX: 'auto' }}>
                <table className="sc-table">
                  <thead>
                    <tr>
                      <th>Bowler</th>
                      <th className="num">O</th>
                      <th className="num">R</th>
                      <th className="num">W</th>
                      <th className="num">Eco</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inn.bowlers.map((bw) => (
                      <tr key={bw.name}>
                        <td className="batter-cell">{bw.name}</td>
                        <td className="num">{bw.overs}</td>
                        <td className="num">{bw.runs}</td>
                        <td className="num" style={{ color: 'var(--emerald)', fontWeight: 700 }}>{bw.wickets}</td>
                        <td className="num">{bw.economy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {inn.fallOfWickets?.length > 0 && (
                <div style={{ marginTop: 14, fontSize: 12, color: 'var(--text-muted)' }}>
                  <strong style={{ color: 'var(--text-secondary)' }}>Fall of Wickets: </strong>
                  {inn.fallOfWickets
                    .map((f) => `${f.runs}/${f.wicket} (${f.batter}, ${f.overs})`)
                    .join(' · ')}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
