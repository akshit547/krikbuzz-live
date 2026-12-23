import React, { useEffect, useState } from 'react';
import { Lock, Target } from 'lucide-react';
import { apiRequest } from '../api.js';
import { useAuth } from '../hooks/useAuth.jsx';

const BUCKETS = [
  { id: '0-5', label: '0–5', hint: 'Tight over' },
  { id: '6-10', label: '6–10', hint: 'Steady over' },
  { id: '11+', label: '11+', hint: 'Big over' },
];

export function PredictionsPanel({ matchId, scoreboard, onRequireAuth }) {
  const { user } = useAuth();
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [myPredictions, setMyPredictions] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState(null);

  const windowInfo = scoreboard?.predictionWindow;
  const nextOver = windowInfo?.nextPredictableOver;
  const currentInnings = scoreboard?.currentInnings || 1;

  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`)
      .then((res) => setMyPredictions(res.predictions || []))
      .catch(() => {});
  }, [matchId, user, scoreboard?.cycle, scoreboard?.lastSeq]);

  const existingForNext = myPredictions.find(
    (p) => p.innings === currentInnings && p.over === nextOver
  );

  const handlePredict = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!nextOver) return;
    setSubmitting(true);
    setMessage(null);
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: 'POST',
        body: {
          innings: currentInnings,
          over: nextOver,
          bucket: selectedBucket,
        },
      });
      setMyPredictions((prev) => [res.prediction, ...prev]);
      setMessage({
        type: 'success',
        text: `Locked in "${selectedBucket}" for Inn ${currentInnings}, Over ${nextOver}.`,
      });
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="card" aria-label="Over predictions">
      <div className="card-header">
        <h2 className="card-title">
          <Target size={16} color="var(--emerald)" />
          Predict Next Over
        </h2>
        <span className="badge badge-amber">10 pts exact · 3 close</span>
      </div>

      <div className="card-body">
        {message && (
          <div className={`alert alert-${message.type === 'error' ? 'error' : 'success'}`} role="status">
            {message.text}
          </div>
        )}

        {!windowInfo?.canPredict || !nextOver ? (
          <div className="empty-state">
            <Lock size={20} style={{ marginBottom: 6, opacity: 0.7 }} />
            <div>All overs in this innings have started or finished. New predictions open when the next innings starts!</div>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>
                Innings <strong>{currentInnings}</strong> ·{' '}
                <strong style={{ color: 'var(--emerald)' }}>Over {nextOver}</strong>
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Locks on ball {nextOver - 1}.1
              </span>
            </div>

            <div className="bucket-grid" role="radiogroup" aria-label="Predicted runs bucket">
              {BUCKETS.map((b) => (
                <button
                  key={b.id}
                  id={`bucket-${b.id}`}
                  type="button"
                  role="radio"
                  aria-checked={selectedBucket === b.id}
                  className={`bucket-btn ${selectedBucket === b.id ? 'selected' : ''}`}
                  disabled={Boolean(existingForNext) || submitting}
                  onClick={() => setSelectedBucket(b.id)}
                >
                  <span className="bucket-val">{b.label}</span>
                  <span className="bucket-sub">{b.hint}</span>
                </button>
              ))}
            </div>

            {existingForNext ? (
              <div className="alert alert-info">
                <Lock size={14} />
                Your prediction for Over {nextOver} is locked: <strong className="mono">{existingForNext.bucket}</strong>
              </div>
            ) : (
              <button
                id="submit-prediction-btn"
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={submitting}
                onClick={handlePredict}
              >
                {user
                  ? submitting
                    ? 'Locking prediction…'
                    : `Predict ${selectedBucket} for Over ${nextOver}`
                  : 'Sign in to predict'}
              </button>
            )}
          </>
        )}

        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>
            Over Lock Status
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(windowInfo?.availableOvers || []).map((ov) => (
              <span
                key={ov.over}
                className={`badge ${
                  ov.status === 'open'
                    ? 'badge-emerald'
                    : ov.status === 'locked'
                    ? 'badge-amber'
                    : 'badge-sky'
                }`}
              >
                Ov {ov.over}: {ov.status}
              </span>
            ))}
          </div>
        </div>

        {myPredictions.length > 0 && (
          <div className="pred-list">
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Your Picks (Cycle #{scoreboard?.cycle})
            </div>
            {myPredictions.map((p) => (
              <div key={p.id} className="pred-row">
                <div>
                  <strong>Inn {p.innings}, Ov {p.over}</strong>
                  <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>
                    Picked <span className="mono">{p.bucket}</span>
                  </span>
                </div>
                {p.scoredAt ? (
                  <span
                    className={`badge ${
                      p.points === 10 ? 'badge-emerald' : p.points === 3 ? 'badge-amber' : 'badge-live'
                    }`}
                  >
                    {p.actualRuns} runs · +{p.points}
                  </span>
                ) : (
                  <span className="badge badge-sky">Pending</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
