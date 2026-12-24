import React from 'react';
import { X } from 'lucide-react';

export function WicketToast({ event, onDismiss }) {
  if (!event) return null;
  return (
    <div className="wicket-toast" role="alert" aria-live="assertive">
      <div>
        <strong style={{ letterSpacing: '0.03em' }}>WICKET!</strong>{' '}
        <span>
          {event.dismissalBatter || event.batter} ({event.wicketType || 'out'}) b {event.bowler}
        </span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss wicket alert"
        style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', padding: 2 }}
      >
        <X size={16} />
      </button>
    </div>
  );
}
