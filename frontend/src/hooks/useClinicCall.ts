import { useState, useEffect, useRef, useCallback } from 'react';
import protobuf from 'protobufjs';

export interface Slot {
  id: number;
  doctor_id: number;
  date: string;
  time: string;
  is_booked: number;
}

export interface Doctor {
  id: number;
  name: string;
  specialty: string;
  slots: Slot[];
}

export interface Appointment {
  id: number;
  patient_phone: string;
  doctor_id: number;
  doctor_name: string;
  specialty: string;
  slot_id: number;
  date: string;
  time: string;
  status: string;
  created_at: string;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export type CallState = 'idle' | 'connecting' | 'connected' | 'ended';

const PROTO_SCHEMA = `
syntax = "proto3";
package pipecat;
message TextFrame { uint64 id = 1; string name = 2; string text = 3; }
message AudioRawFrame { uint64 id = 1; string name = 2; bytes audio = 3; uint32 sample_rate = 4; uint32 num_channels = 5; }
message TranscriptionFrame { uint64 id = 1; string name = 2; string text = 3; string user_id = 4; string timestamp = 5; }
message Frame {
  oneof frame {
    TextFrame text = 1;
    AudioRawFrame audio = 2;
    TranscriptionFrame transcription = 3;
  }
}
`;

export function useClinicCall() {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);

  const [callState, setCallState] = useState<CallState>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [pttMode, setPttMode] = useState(false);
  const [isTalking, setIsTalking] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [audioLevels, setAudioLevels] = useState<number[]>(new Array(16).fill(14));

  const audioWsRef = useRef<WebSocket | null>(null);
  const eventWsRef = useRef<WebSocket | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const frameTypeRef = useRef<protobuf.Type | null>(null);
  const isMutedRef = useRef(false);
  const botSpeakingUntilRef = useRef(0);
  const pttRef = useRef({ pttMode: false, isTalking: false });

  useEffect(() => {
    const root = protobuf.parse(PROTO_SCHEMA).root;
    frameTypeRef.current = root.lookupType('pipecat.Frame');
  }, []);

  const refreshSchedule = useCallback(async () => {
    try {
      const [docRes, apptRes] = await Promise.all([
        fetch('/api/doctors'),
        fetch('/api/appointments'),
      ]);
      if (docRes.ok) {
        const d = await docRes.json();
        setDoctors(Array.isArray(d) ? d : (d.doctors || []));
      }
      if (apptRes.ok) {
        const a = await apptRes.json();
        setAppointments(Array.isArray(a) ? a : (a.appointments || []));
      }
    } catch (err) {
      console.error('Failed to sync clinic state:', err);
    }
  }, []);

  useEffect(() => {
    refreshSchedule();
    let eventWs: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connectEvents = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      eventWs = new WebSocket(`${protocol}://${window.location.host}/ws/events`);
      eventWsRef.current = eventWs;

      eventWs.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          const data = msg.payload || msg;
          if (msg.type === 'STATE_UPDATED') {
            refreshSchedule();
            if (data?.appointment_id) {
              setHighlightedId(data.appointment_id);
              setTimeout(() => setHighlightedId(null), 2600);
            }
          } else if (msg.type === 'TRANSCRIPT' && data?.text) {
            setTranscripts((prev) => {
              const role = data.role === 'user' ? 'user' : 'assistant';
              const text = String(data.text).trim();
              const last = prev[prev.length - 1];
              if (last && last.role === role && last.text === text) return prev;
              return [
                ...prev,
                {
                  id: `${Date.now()}-${Math.random()}`,
                  role,
                  text,
                  timestamp: new Date().toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  }),
                },
              ];
            });
          } else if (msg.type === 'CALL_STATUS' && data?.status === 'ended') {
            setCallState('ended');
          }
        } catch {
          // ignore malformed messages
        }
      };

      eventWs.onclose = () => {
        reconnectTimer = window.setTimeout(connectEvents, 2000);
      };
    };

    connectEvents();
    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      eventWs?.close();
    };
  }, [refreshSchedule]);

  useEffect(() => {
    if (callState !== 'connected') {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [callState]);

  const playPcmChunk = useCallback((pcmBytes: Uint8Array, sampleRate: number) => {
    if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
      playbackCtxRef.current = new AudioContext({ sampleRate: sampleRate || 16000 });
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    }
    const ctx = playbackCtxRef.current;
    if (ctx.state === 'suspended') ctx.resume();

    const int16 = new Int16Array(
      pcmBytes.buffer,
      pcmBytes.byteOffset,
      Math.floor(pcmBytes.byteLength / 2)
    );
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    let sum = 0;
    for (let i = 0; i < int16.length; i++) {
      const sample = int16[i] / 32768;
      float32[i] = sample;
      sum += Math.abs(sample);
    }

    const level = Math.min(95, Math.max(16, Math.round((sum / int16.length) * 420)));
    setAudioLevels((prev) => prev.map((_, idx) => Math.max(14, level - Math.abs(idx - 7.5) * 4)));

    const buffer = ctx.createBuffer(1, float32.length, sampleRate || 16000);
    buffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startTime = Math.max(ctx.currentTime, nextPlayTimeRef.current);
    source.start(startTime);
    nextPlayTimeRef.current = startTime + buffer.duration;
    botSpeakingUntilRef.current =
      Date.now() + Math.max(0, (nextPlayTimeRef.current - ctx.currentTime) * 1000) + 250;
  }, []);

  const cleanupAudio = useCallback(() => {
    try { recognitionRef.current?.stop(); } catch {}
    recognitionRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    if (captureCtxRef.current && captureCtxRef.current.state !== 'closed') {
      captureCtxRef.current.close();
    }
    if (playbackCtxRef.current && playbackCtxRef.current.state !== 'closed') {
      playbackCtxRef.current.close();
    }
    setAudioLevels(new Array(16).fill(14));
  }, []);

  const endCall = useCallback(() => {
    audioWsRef.current?.close();
    audioWsRef.current = null;
    cleanupAudio();
    setCallState('ended');
    setIsTalking(false);
    pttRef.current.isTalking = false;
  }, [cleanupAudio]);

  const recognitionRef = useRef<any>(null);

  const startCall = useCallback(async () => {
    setTranscripts([]);
    setCallState('connecting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${protocol}://${window.location.host}/ws/audio`);
      ws.binaryType = 'arraybuffer';
      audioWsRef.current = ws;

      ws.onopen = async () => {
        const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (SpeechRec) {
          const rec = new SpeechRec();
          rec.lang = "en-IN";
          rec.continuous = true;
          rec.interimResults = false;
          rec.onresult = (event: any) => {
            if (isMutedRef.current) return;
            for (let i = event.resultIndex; i < event.results.length; i++) {
              if (event.results[i].isFinal) {
                const spoken = event.results[i][0].transcript.trim();
                if (spoken && eventWsRef.current?.readyState === WebSocket.OPEN) {
                  eventWsRef.current.send(JSON.stringify({ type: "TEXT_TURN", text: spoken }));
                }
              }
            }
          };
          rec.onerror = () => {};
          rec.onend = () => {
            if (audioWsRef.current?.readyState === WebSocket.OPEN) {
              try { rec.start(); } catch {}
            }
          };
          try { rec.start(); recognitionRef.current = rec; } catch {}
        }
        setCallState('connected');
        const audioCtx = new AudioContext();
        await audioCtx.resume();
        captureCtxRef.current = audioCtx;

        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);

        processor.onaudioprocess = (e) => {
          if (
            ws.readyState !== WebSocket.OPEN ||
            isMutedRef.current ||
            !frameTypeRef.current ||
            Date.now() < botSpeakingUntilRef.current
          ) {
            return;
          }
          if (pttRef.current.pttMode && !pttRef.current.isTalking) {
            return;
          }

          const input = e.inputBuffer.getChannelData(0);
          const ratio = audioCtx.sampleRate / 16000;
          const outLen = Math.floor(input.length / ratio);
          const pcm16 = new Int16Array(outLen);
          let energy = 0;

          for (let i = 0; i < outLen; i++) {
            const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] * 3.8));
            pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
            energy += Math.abs(s);
          }

          const micLevel = Math.min(90, Math.max(14, Math.round((energy / (outLen || 1)) * 450)));
          setAudioLevels((prev) =>
            prev.map((_, idx) => Math.max(14, micLevel - Math.abs(idx - 7.5) * 4))
          );

          const payload = frameTypeRef.current.create({
            audio: {
              audio: new Uint8Array(pcm16.buffer),
              sampleRate: 16000,
              numChannels: 1,
            },
          });
          ws.send(frameTypeRef.current.encode(payload).finish());
        };

        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      };

      ws.onmessage = (evt) => {
        if (!(evt.data instanceof ArrayBuffer) || !frameTypeRef.current) return;
        try {
          const decoded = frameTypeRef.current.decode(new Uint8Array(evt.data)) as unknown as {
            audio?: { audio: Uint8Array; sampleRate: number };
          };
          if (decoded.audio?.audio) {
            playPcmChunk(decoded.audio.audio, decoded.audio.sampleRate);
          }
        } catch {
          // ignore non-audio control frames
        }
      };

      ws.onclose = () => {
        cleanupAudio();
        setCallState((prev) => (prev === 'idle' ? 'idle' : 'ended'));
      };
    } catch (err) {
      console.error('Microphone or WebSocket error:', err);
      setCallState('ended');
    }
  }, [cleanupAudio, playPcmChunk]);

  const toggleMute = useCallback(() => {
    setIsMuted((m) => {
      isMutedRef.current = !m;
      return !m;
    });
  }, []);

  const togglePttMode = useCallback(() => {
    setPttMode((m) => {
      pttRef.current.pttMode = !m;
      return !m;
    });
  }, []);

  const startTalking = useCallback(() => {
    pttRef.current.isTalking = true;
    setIsTalking(true);
  }, []);

  const stopTalking = useCallback(() => {
    pttRef.current.isTalking = false;
    setIsTalking(false);
    const ws = audioWsRef.current;
    const FrameType = frameTypeRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && FrameType) {
      const silence = new Int16Array(16000);
      const payload = FrameType.create({
        audio: {
          audio: new Uint8Array(silence.buffer),
          sampleRate: 16000,
          numChannels: 1,
        },
      });
      ws.send(FrameType.encode(payload).finish());
    }
  }, []);

  return {
    doctors,
    appointments,
    highlightedId,
    callState,
    isMuted,
    pttMode,
    isTalking,
    elapsedSeconds,
    transcripts,
    audioLevels,
    startCall,
    endCall,
    toggleMute,
    togglePttMode,
    startTalking,
    stopTalking,
    resetCall: () => setCallState('idle'),
    sendTextTurn: (text: string) => {
      if (eventWsRef.current?.readyState === WebSocket.OPEN && text.trim()) {
        eventWsRef.current.send(JSON.stringify({ type: "TEXT_TURN", text: text.trim() }));
      }
    },
  };
}
