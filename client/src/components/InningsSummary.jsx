import React from 'react';
import { Sparkles, Trophy } from 'lucide-react';

export function InningsSummary({ summaries }) {
  if (!summaries || summaries.length === 0) return null;

  return (
    <section aria-label="Innings summaries" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {summaries.map((sum) => (
        <article key={`${sum.cycle}-${sum.innings}`} className="summary-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="card-title" style={{ color: 'var(--text-primary)' }}>
              <Trophy size={15} />
              {sum.title}
            </h2>
            <span className={`badge ${sum.aiGenerated ? 'badge-sky' : 'badge-emerald'}`}>
              <Sparkles size={10} />
              {sum.aiGenerated ? 'Gemini Summary' : 'Grounded Summary'}
            </span>
          </div>
          <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--text-primary)' }}>
            {sum.overview}
          </p>
          <ul className="summary-list">
            {(sum.highlights || []).map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}
