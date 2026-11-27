import json
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pipecat.frames.frames import TranscriptionFrame, UserStoppedSpeakingFrame

from app.database import init_db, get_db
from app.events import broadcaster
from app.pipeline import run_websocket_bot

@asynccontextmanager
async def lifespan(app: FastAPI):
    broadcaster.active_task = None
    await init_db()
    yield

app = FastAPI(title="NexovAI Voice Clinic Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
async def health_check():
    return {"status": "ok", "service": "nexovai-voice-clinic"}

@app.get("/api/doctors")
async def list_doctors_and_slots():
    db = await get_db()
    try:
        doc_cur = await db.execute("SELECT id, name, specialty FROM doctors ORDER BY id")
        doctors = [dict(r) for r in await doc_cur.fetchall()]

        slot_cur = await db.execute("SELECT id, doctor_id, date, time, is_booked FROM slots ORDER BY date, id")
        slots = [dict(r) for r in await slot_cur.fetchall()]

        for doc in doctors:
            doc["slots"] = [s for s in slots if s["doctor_id"] == doc["id"]]
        return {"doctors": doctors}
    finally:
        await db.close()

@app.get("/api/appointments")
async def list_appointments():
    db = await get_db()
    try:
        cur = await db.execute("""
            SELECT a.id, a.patient_phone, a.status, a.created_at,
                   d.name AS doctor_name, d.specialty,
                   s.date, s.time
            FROM appointments a
            JOIN doctors d ON a.doctor_id = d.id
            JOIN slots s ON a.slot_id = s.id
            ORDER BY a.id DESC
        """)
        rows = [dict(r) for r in await cur.fetchall()]
        return {"appointments": rows}
    finally:
        await db.close()

@app.websocket("/ws/audio")
async def audio_websocket(websocket: WebSocket):
    await websocket.accept()
    await run_websocket_bot(websocket)

@app.websocket("/ws/events")
async def events_websocket(ws: WebSocket):
    await broadcaster.connect(ws)
    try:
        while True:
            raw = await ws.receive_text()
            try:
                data = json.loads(raw)
                if data.get("type") == "TEXT_TURN" and data.get("text") and getattr(broadcaster, "active_task", None):
                    await broadcaster.active_task.queue_frames([
                        TranscriptionFrame(text=str(data["text"]).strip(), user_id="caller", timestamp=""), UserStoppedSpeakingFrame()
                    ])
            except Exception:
                pass
    except WebSocketDisconnect:
        broadcaster.disconnect(ws)
