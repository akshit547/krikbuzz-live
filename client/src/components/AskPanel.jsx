import React, { useRef, useState } from 'react';
import { Mic, MicOff, Send, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { apiRequest } from '../api.js';

const QUICK_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'Last 5 balls?',
  'What is the weather?',
];

export function AskPanel({ matchId }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const recognitionRef = useRef(null);

  const ask = async (rawQ) => {
    const clean = String(rawQ ?? question).trim();
    if (!clean) return;

    setLoading(true);
    setError('');
    setQuestion('');
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        body: { question: clean },
      });
      const entry = {
        id: `${Date.now()}-${Math.random()}`,
        q: clean,
        a: res.answer,
        source: res.source,
        asOfSeq: res.asOfSeq,
      };
      setHistory((prev) => [entry, ...prev]);

      if (speakReplies && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.answer);
        utter.rate = 1.03;
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const toggleVoice = () => {
    const SpeechRecognition =
      typeof window !== 'undefined' &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (!SpeechRecognition) {
      setError('Voice input is not supported in this browser. Try Chrome, Edge, or Safari.');
      return;
    }

    if (recording && recognitionRef.current) {
      recognitionRef.current.stop();
      setRecording(false);
      return;
    }

    setError('');
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    let finalTranscript = '';
    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += transcript;
        else interim += transcript;
      }
      setQuestion((finalTranscript || interim).trim());
    };

    recognition.onerror = () => {
      setRecording(false);
      setError('Could not capture voice audio. Check microphone permission and try again.');
    };

    recognition.onend = () => {
      setRecording(false);
      if (finalTranscript.trim()) {
        ask(finalTranscript.trim());
      }
    };

    setRecording(true);
    recognition.start();
  };

  return (
    <section className="card" aria-label="Ask the match AI assistant">
      <div className="card-header">
        <h2 className="card-title">
          <Sparkles size={16} color="var(--emerald)" />
          Ask the Match
        </h2>
        <button
          type="button"
          className={`icon-btn ${speakReplies ? 'active' : ''}`}
          style={{ width: 30, height: 30 }}
          onClick={() => setSpeakReplies((v) => !v)}
          aria-label={speakReplies ? 'Mute spoken answers' : 'Read AI answers aloud'}
          title={speakReplies ? 'Voice playback ON' : 'Voice playback OFF'}
        >
          {speakReplies ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
      </div>

      <div className="card-body">
        <div className="prompt-chips">
          {QUICK_QUESTIONS.map((q) => (
            <button key={q} type="button" className="chip-btn" onClick={() => ask(q)} disabled={loading}>
              {q}
            </button>
          ))}
        </div>

        {error && (
          <div className="alert alert-error" role="alert">{error}</div>
        )}

        <form
          className="input-row"
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
          style={{ marginBottom: 12 }}
        >
          <input
            id="ask-input"
            type="text"
            className="text-input"
            placeholder={recording ? 'Listening… speak your question' : 'Ask stats from stored match data…'}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            aria-label="Ask a question about the match"
          />
          <button
            id="voice-ask-btn"
            type="button"
            className={`icon-btn mic-btn ${recording ? 'recording' : ''}`}
            onClick={toggleVoice}
            aria-label={recording ? 'Stop voice recording' : 'Ask using voice'}
            title="Voice Ask the Match"
          >
            {recording ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
          <button
            id="ask-send-btn"
            type="submit"
            className="btn btn-primary"
            disabled={loading || !question.trim()}
            aria-label="Ask question"
          >
            <Send size={15} />
          </button>
        </form>

        <div className="messages-scroll" style={{ height: 245, marginBottom: 0 }}>
          {loading && (
            <div className="qa-item">
              <div className="skeleton" style={{ width: '65%' }} />
              <div className="skeleton" style={{ width: '90%' }} />
            </div>
          )}

          {history.length === 0 && !loading ? (
            <div className="empty-state">
              Grounded strictly in stored ball-by-ball records — try asking &ldquo;Who is the top scorer?&rdquo; or test a guardrail with &ldquo;What is the weather?&rdquo;.
            </div>
          ) : (
            history.map((item) => (
              <div key={item.id} className="qa-item">
                <div className="qa-q">{item.q}</div>
                <div className="qa-a">{item.a}</div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 10.5, color: 'var(--text-muted)' }}>
                  <span className="badge badge-emerald">
                    {item.source === 'gemini'
                      ? 'Gemini · Verified'
                      : item.source === 'refusal-guard'
                      ? 'Refusal Guard'
                      : 'Grounded Data'}
                  </span>
                  {item.asOfSeq > 0 && <span className="mono">as of seq #{item.asOfSeq}</span>}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
