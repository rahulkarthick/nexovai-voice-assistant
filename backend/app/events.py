import json
from typing import Set
from fastapi import WebSocket

class EventBroadcaster:
    """Manages active dashboard WebSocket connections for live transcripts and DB mutations."""
    def __init__(self):
        self.connections: Set[WebSocket] = set()

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.connections.add(ws)

    def disconnect(self, ws: WebSocket):
        self.connections.discard(ws)

    async def broadcast(self, event_type: str, payload: dict):
        message = json.dumps({"type": event_type, **payload})
        stale = []
        for ws in self.connections:
            try:
                await ws.send_text(message)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.connections.discard(ws)

broadcaster = EventBroadcaster()
