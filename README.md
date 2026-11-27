# NexovAI Clinic Desk — Real-Time Voice Appointment Receptionist

Production-grade, full-duplex AI voice receptionist built for the **NexovAI Forward Deployed Engineer (FDE)** assessment. Callers converse naturally in the browser with **Maya** to check doctor availability, book appointments, and cancel existing bookings—while clinic staff monitor live schedule mutations and transcripts in real time without page reloads.

---

## Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                     Browser (React 19 + TypeScript)                     │
│  Web Audio API (16kHz PCM, Zero-Gain Echo Isolation) + Live Dashboard   │
└───────────────┬─────────────────────────────────────────▲───────────────┘
                │ WS /ws/audio (Binary Protobuf)          │ WS /ws/events (JSON)
                ▼                                         │
┌─────────────────────────────────────────────────────────┴───────────────┐
│                   FastAPI + Pipecat Real-Time Server                    │
│                                                                         │
│  FastAPIWebsocketTransport ──► Silero VAD ──► Speech-to-Text            │
│                                                    │                    │
│                                                    ▼                    │
│  ElevenLabs Flash TTS ◄── Google Gemini Native Function Calling         │
│   (eleven_flash_v2_5)       ├── check_doctor_availability(doctor, date) │
│                             ├── book_appointment(phone, slot_id)        │
│                             └── cancel_appointment(phone)               │
│                                          │                              │
│                                          ▼                              │
│                             Async SQLite (WAL Mode)                     │
└─────────────────────────────────────────────────────────────────────────┘
```

### LLM & Voice Stack
- **Orchestration Framework:** Pipecat (`FastAPIWebsocketTransport` + `ProtobufFrameSerializer`)
- **Voice Activity Detection:** Silero VAD (`SileroVADAnalyzer`)
- **LLM & Function Calling:** Google Gemini (`gemini-3.5-flash-lite` / `gemini-3.8-flash` via `google-genai` with automatic multi-model fallback)
- **Speech-to-Text & Text-to-Speech:** ElevenLabs (`eleven_flash_v2_5` streaming TTS) + low-latency `en-IN` speech transcription
- **Persistence & Realtime Sync:** Async SQLite (`aiosqlite` in `WAL` mode) + dedicated `EventBroadcaster` WebSocket

---

## Repository Structure

```text
nexovai-voice-assistant/
├── .gitignore                        # Excludes .env, venv/, node_modules/, and SQLite WAL files
├── Makefile                          # One-command targets: make backend | make frontend | make test
├── README.md                         # System architecture, FDE design decisions & setup guide
├── backend/
│   ├── .env.example                  # Required environment variables template
│   ├── requirements.txt              # Pinned Python dependencies
│   ├── app/
│   │   ├── main.py                   # FastAPI REST endpoints (/health, /api/*) & WebSockets
│   │   ├── database.py               # SQLite WAL initialization & deterministic practitioner seed data
│   │   ├── tools.py                  # Atomic transactional DB tools & phone normalization
│   │   ├── events.py                 # Real-time WebSocket event broadcaster
│   │   └── pipeline.py               # Pipecat voice pipeline, VAD, Gemini tool loop & TTS
│   └── tests/
│       └── test_clinic_tools.py      # Automated pytest suite for atomic booking & cancellation
└── frontend/
    ├── vite.config.ts                # Dev proxy routing /api and /ws cleanly to FastAPI :8000
    └── src/
        ├── App.tsx                   # Clinic Desk layout, live KPIs & floating call drawer
        ├── hooks/useClinicCall.ts    # Web Audio 16kHz PCM streaming, Protobuf codec & live sync
        └── components/
            ├── DoctorCards.tsx       # Practitioner availability cards with live slot badges
            ├── AppointmentTable.tsx  # Live Confirmed Appointments log with green highlight flash
            └── PhoneDrawer.tsx       # Phone-style call interface, timer, audio waveform & transcript
```

---

## Production & Forward Deployed Engineering (FDE) Highlights

1. **Atomic Double-Booking Prevention (`backend/app/tools.py`):**
   - `book_appointment` executes `UPDATE slots SET is_booked = 1 WHERE id = ? AND is_booked = 0` inside a single SQLite WAL transaction. If two callers attempt to claim the same slot concurrently, the second update affects `0` rows, rolls back cleanly, and prompts Maya to offer another open slot.
2. **Zero-Signup Caller Identity & Read-Back Guardrail (`backend/app/pipeline.py`):**
   - Callers authenticate strictly by their spoken 10-digit phone number (no login, OTP, or caller-ID).
   - `normalize_phone` sanitizes formatting (`+91`, spaces, hyphens), while `SYSTEM_PROMPT` enforces a mandatory digit read-back confirmation before any booking or cancellation mutation executes.
3. **Dual-WebSocket Separation (`/ws/audio` vs. `/ws/events`):**
   - High-frequency binary Protobuf audio frames stay isolated on `/ws/audio`, while `/ws/events` pushes lightweight JSON `STATE_UPDATED` and `TRANSCRIPT` messages to React—updating slot badges and highlighting newly booked rows in green without polling.
4. **Acoustic Echo Isolation & Resilience (`frontend/src/hooks/useClinicCall.ts`):**
   - Microphone capture routes through a zero-gain `GainNode` with `echoCancellation: true` and non-interruptible greeting playback to prevent laptop speaker-to-mic feedback loops.

---

## Local Setup & Execution

### 1. Backend
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # Add GEMINI_API_KEY and ELEVENLABS_API_KEY
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Open **`http://localhost:5173`** in Chrome and click **"Try Voice Call"**.

### 3. Run Automated Tests
```bash
cd backend && source venv/bin/activate
pip install pytest pytest-asyncio
python -m pytest -v
```
