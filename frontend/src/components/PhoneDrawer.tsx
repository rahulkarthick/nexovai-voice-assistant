import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Mic, MicOff, Clock, Activity, X, Send } from 'lucide-react';
import type { CallState, TranscriptEntry } from '../hooks/useClinicCall';

interface PhoneDrawerProps {
  open: boolean;
  callState: CallState;
  isMuted: boolean;
  elapsedSeconds: number;
  transcripts: TranscriptEntry[];
  audioLevels: number[];
  onClose: () => void;
  onEndCall: () => void;
  onToggleMute: () => void;
  onSendText?: (text: string) => void;
  onRestartCall: () => void;
}

function formatDuration(sec: number) {
  const safe = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0;
  const m = Math.floor(safe / 60).toString().padStart(2, '0');
  const s = (safe % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export function PhoneDrawer({
  open,
  callState,
  isMuted,
  elapsedSeconds,
  transcripts = [],
  audioLevels = [],
  onClose,
  onEndCall,
  onToggleMute,
  onSendText,
  onRestartCall,
}: PhoneDrawerProps) {
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcripts]);

  if (!open) return null;

  const safeLevels = Array.isArray(audioLevels) && audioLevels.length > 0 ? audioLevels : new Array(16).fill(14);
  const safeTranscripts = Array.isArray(transcripts) ? transcripts : [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || !onSendText) return;
    onSendText(draft);
    setDraft('');
  };

  return (
    <div className="fixed bottom-6 right-6 z-50 w-[380px] max-w-[calc(100vw-2rem)]">
      <div className="flex h-[560px] w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">Maya • Clinic Reception</h3>
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <span className="capitalize">{callState || 'idle'}</span>
                {callState === 'connected' && (
                  <>
                    <span>•</span>
                    <span className="font-mono text-emerald-400">
                      {formatDuration(elapsedSeconds)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex h-14 items-center justify-center gap-1.5 border-b border-slate-100 bg-slate-50 px-6">
          {safeLevels.map((val, idx) => (
            <div
              key={idx}
              style={{ height: `${Math.max(14, Number(val) || 14)}%` }}
              className={`w-1.5 rounded-full transition-all duration-100 ${
                callState === 'connected' ? 'bg-emerald-500' : 'bg-slate-300'
              }`}
            />
          ))}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {safeTranscripts.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-400">
              <Clock className="mb-2 h-5 w-5 text-slate-300" />
              <p>
                {callState === 'connecting'
                  ? 'Establishing Pipecat audio stream...'
                  : 'Speak naturally into your mic or type below.'}
              </p>
            </div>
          ) : (
            safeTranscripts.map((item, i) => (
              <div
                key={item?.id || i}
                className={`flex flex-col ${
                  item?.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <span className="mb-1 font-mono text-[10px] uppercase text-slate-400">
                  {item?.role === 'user' ? 'Caller' : 'Maya'} • {item?.timestamp || ''}
                </span>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                    item?.role === 'user'
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-800'
                  }`}
                >
                  {item?.text || ''}
                </div>
              </div>
            ))
          )}
          <div ref={transcriptEndRef} />
        </div>

        {callState === 'connected' && onSendText && (
          <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-slate-100 bg-slate-50 px-3 py-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Speak or type to Maya..."
              className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-slate-400"
            />
            <button
              type="submit"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-slate-900 text-white hover:bg-slate-800"
              title="Send message"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        )}

        <div className="flex items-center justify-center gap-4 border-t border-slate-100 bg-white px-5 py-3.5">
          {callState === 'connected' || callState === 'connecting' ? (
            <>
              <button
                onClick={onToggleMute}
                className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border transition ${
                  isMuted
                    ? 'border-amber-200 bg-amber-50 text-amber-600'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
                title={isMuted ? 'Unmute Mic' : 'Mute Mic'}
              >
                {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>

              <button
                onClick={onEndCall}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-rose-600 text-white shadow-sm transition hover:bg-rose-700"
                title="End Call"
              >
                <PhoneOff className="h-5 w-5" />
              </button>
            </>
          ) : (
            <button
              onClick={onRestartCall}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-emerald-600 px-6 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-emerald-700"
            >
              <Phone className="h-4 w-4" />
              Start New Call
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
