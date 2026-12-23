import React, { useState } from 'react';
import { FastForward, Pause, Play, RotateCcw, Shield, X } from 'lucide-react';
import { apiRequest } from '../api.js';

const OUTCOMES = ['0', '1', '2', '4', '6', 'W', 'Wd', 'Nb'];

export function AdminPanel({ matchId, onClose }) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const trigger = async (body, label) => {
    setBusy(true);
    setStatusMsg('');
    try {
      await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
        method: 'POST',
        body,
      });
      setStatusMsg(`Executed: ${label}`);
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Admin simulator controls">
      <div className="modal-card">
        <div className="card-header">
          <h2 className="card-title">
            <Shield size={16} color="var(--amber)" />
            Admin Simulator Console
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close admin panel">
            <X size={16} />
          </button>
        </div>

        <div className="card-body">
          <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-muted)' }}>
            Admin-only endpoint (<code className="mono">POST /api/matches/{matchId}/simulate</code>). Force deliveries to test wickets, wides, over completion, and innings summaries live.
          </p>

          {statusMsg && (
            <div className="alert alert-info" role="status">{statusMsg}</div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => trigger({ action: 'ball' }, 'Random ball')}>
              <Play size={13} /> Bowl Ball
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => trigger({ action: 'fast_forward_over' }, 'Fast-forward over')}>
              <FastForward size={13} /> Finish Over
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => trigger({ action: 'pause' }, 'Pause auto-loop')}>
              <Pause size={13} /> Pause
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => trigger({ action: 'resume' }, 'Resume auto-loop')}>
              <Play size={13} /> Resume
            </button>
            <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => trigger({ action: 'reset' }, 'Reset match cycle')}>
              <RotateCcw size={13} /> New Cycle
            </button>
          </div>

          <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Force Specific Delivery
          </div>
          <div className="admin-grid">
            {OUTCOMES.map((o) => (
              <button
                key={o}
                type="button"
                className={`btn btn-sm ${o === 'W' ? 'btn-danger' : ''}`}
                disabled={busy}
                onClick={() => trigger({ action: 'ball', outcome: o }, `Outcome ${o}`)}
              >
                {o}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
