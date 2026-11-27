import io
import os
import wave
import httpx
from typing import AsyncGenerator
from dotenv import load_dotenv
from loguru import logger
import asyncio
from faster_whisper import WhisperModel
from google import genai
from google.genai import types

from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.audio.vad.vad_analyzer import VADParams
from pipecat.frames.frames import (
    AudioRawFrame,
    EndFrame,
    ErrorFrame,
    Frame,
    LLMFullResponseEndFrame,
    LLMFullResponseStartFrame,
    TextFrame,
    TranscriptionFrame,
    TTSSpeakFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.runner import PipelineRunner
from pipecat.pipeline.task import PipelineParams, PipelineTask
from pipecat.processors.aggregators.openai_llm_context import OpenAILLMContext, OpenAILLMContextFrame
from pipecat.processors.aggregators.llm_response import LLMUserContextAggregator, LLMAssistantContextAggregator
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.serializers.protobuf import ProtobufFrameSerializer
from pipecat.services.ai_services import LLMService, STTService
from pipecat.services.elevenlabs import ElevenLabsTTSService
from pipecat.transports.network.fastapi_websocket import (
    FastAPIWebsocketParams,
    FastAPIWebsocketTransport,
)

from app.tools import check_doctor_availability, book_appointment, cancel_appointment
from app.events import broadcaster

load_dotenv(override=True)

SYSTEM_PROMPT = """You are Maya, a helpful and concise voice receptionist at NexovAI Clinic.
Keep every spoken response under 15 words (1 short sentence) so callers can reply immediately. Never use markdown, bullet points, or emojis.

CORE RULES:
1. When a caller asks about availability or wants to book, call check_doctor_availability once, list the matching doctors, dates, times, and Slot IDs briefly, and ask which slot and 10-digit phone number they want.
2. When the caller provides a slot and a 10-digit phone number, read back the 10-digit phone number clearly and ask "Should I confirm this booking?".
3. As soon as the caller says yes, confirm, correct, or book it, IMMEDIATELY call book_appointment(patient_phone, slot_id) with the exact numeric slot_id and 10-digit phone number, then confirm the booking out loud.
4. To cancel, read back their 10-digit phone number, and once they say yes, IMMEDIATELY call cancel_appointment(patient_phone).
5. Upcoming clinic dates: November 28 and November 29, 2026.
"""


_whisper_model = None

def get_whisper():
    global _whisper_model
    if _whisper_model is None:
        logger.info("Loading local Whisper tiny.en STT model...")
        _whisper_model = WhisperModel("tiny.en", device="cpu", compute_type="int8")
    return _whisper_model


class ElevenLabsScribeSTTService(STTService):
    def __init__(self, api_key: str, sample_rate: int = 16000, **kwargs):
        super().__init__(sample_rate=sample_rate, **kwargs)
        self._api_key = api_key
        self._audio_buffer = bytearray()
        self._pre_buffer = bytearray()
        self._is_speaking = False

    async def process_frame(self, frame: Frame, direction: FrameDirection):
        if isinstance(frame, UserStartedSpeakingFrame):
            self._is_speaking = True
            self._audio_buffer = bytearray(self._pre_buffer)
            self._pre_buffer.clear()
            await self.push_frame(frame, direction)
        elif isinstance(frame, AudioRawFrame):
            if self._is_speaking:
                self._audio_buffer.extend(frame.audio)
            else:
                self._pre_buffer.extend(frame.audio)
                if len(self._pre_buffer) > 12800:
                    del self._pre_buffer[:-12800]
        elif isinstance(frame, UserStoppedSpeakingFrame):
            self._is_speaking = False
            audio_bytes = bytes(self._audio_buffer)
            self._audio_buffer.clear()
            await self.push_frame(frame, direction)
            if False and len(audio_bytes) > 3200:
                async for out_frame in self.run_stt(audio_bytes):
                    await self.push_frame(out_frame, direction)
        else:
            await super().process_frame(frame, direction)

    async def run_stt(self, audio: bytes) -> AsyncGenerator[Frame, None]:
        import numpy as np
        audio_np = np.frombuffer(audio, dtype=np.int16).astype(np.float32) / 32768.0

        def _transcribe():
            model = get_whisper()
            segments, _ = model.transcribe(audio_np, beam_size=2, vad_filter=False, initial_prompt="NexovAI Clinic appointment booking. Phone digits: 98765 43210, 93450 48301. Dr. Ananya Rao, Dr. Vikram Menon, Dr. Priya Nair.")
            return " ".join(seg.text.strip() for seg in segments).strip()

        try:
            text = await asyncio.to_thread(_transcribe)
            logger.info(f"Caller STT: {text!r}")
            if text and not text.startswith("[") and not text.startswith("("):
                yield TranscriptionFrame(text=text, user_id="caller", timestamp="")
        except Exception as e:
            logger.error(f"Local Whisper STT error: {e!r}")
            yield ErrorFrame(f"STT error: {e!r}")


class TranscriptObserver(FrameProcessor):
    def __init__(self, role: str):
        super().__init__()
        self.role = role
        self._buffer = []

    async def process_frame(self, frame: Frame, direction: FrameDirection):
        await super().process_frame(frame, direction)
        if self.role == "user" and isinstance(frame, TranscriptionFrame) and frame.text.strip():
            await broadcaster.broadcast("TRANSCRIPT", {"role": "user", "text": frame.text.strip()})
        elif self.role == "assistant":
            if isinstance(frame, TextFrame):
                self._buffer.append(frame.text)
            elif isinstance(frame, LLMFullResponseEndFrame) and self._buffer:
                full_text = "".join(self._buffer).strip()
                self._buffer.clear()
                if full_text:
                    await broadcaster.broadcast("TRANSCRIPT", {"role": "assistant", "text": full_text})
        await self.push_frame(frame, direction)


GEMINI_TOOLS = [
    types.Tool(
        function_declarations=[
            types.FunctionDeclaration(
                name="check_doctor_availability",
                description="Returns available appointment slots optionally filtered by doctor name, medical specialty, or YYYY-MM-DD date.",
                parameters=types.Schema(
                    type="OBJECT",
                    properties={
                        "doctor_name": types.Schema(type="STRING", description="Doctor name or specialty"),
                        "date": types.Schema(type="STRING", description="Date in YYYY-MM-DD format"),
                    },
                ),
            ),
            types.FunctionDeclaration(
                name="book_appointment",
                description="Books an available slot after the caller has confirmed their phone number read-back.",
                parameters=types.Schema(
                    type="OBJECT",
                    properties={
                        "patient_phone": types.Schema(type="STRING", description="Caller confirmed 10-digit phone number"),
                        "slot_id": types.Schema(type="INTEGER", description="Numeric Slot ID from check_doctor_availability"),
                    },
                    required=["patient_phone", "slot_id"],
                ),
            ),
            types.FunctionDeclaration(
                name="cancel_appointment",
                description="Cancels an existing appointment after the caller has confirmed their phone number read-back.",
                parameters=types.Schema(
                    type="OBJECT",
                    properties={
                        "patient_phone": types.Schema(type="STRING", description="Caller confirmed 10-digit phone number"),
                    },
                    required=["patient_phone"],
                ),
            ),
        ]
    )
]


async def execute_tool(name: str, args: dict) -> dict:
    logger.info(f"Executing tool {name} with args={args}")
    if name == "check_doctor_availability":
        slots = await check_doctor_availability(args.get("doctor_name"), args.get("date"))
        return {"slots": slots}
    if name == "book_appointment":
        res = await book_appointment(args.get("patient_phone", ""), int(float(args.get("slot_id", 0))))
        if res.get("ok"):
            await broadcaster.broadcast("STATE_UPDATED", {"action": "BOOKED", "appointment_id": res["appointment_id"]})
        return res
    if name == "cancel_appointment":
        res = await cancel_appointment(args.get("patient_phone", ""))
        if res.get("ok"):
            await broadcaster.broadcast("STATE_UPDATED", {"action": "CANCELLED", "appointment_id": res["appointment_id"]})
        return res
    return {"error": f"Unknown tool {name}"}


class GeminiNativeLLMService(LLMService):
    MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite-preview", "gemini-3-flash-preview", "gemini-3.8-flash"]

    def __init__(self, api_key: str, system_prompt: str, **kwargs):
        super().__init__(**kwargs)
        self._client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})
        self._system_prompt = system_prompt

    async def process_frame(self, frame: Frame, direction: FrameDirection):
        await super().process_frame(frame, direction)
        if isinstance(frame, OpenAILLMContextFrame):
            await self._generate_reply(frame.context)
        else:
            await self.push_frame(frame, direction)

    async def _generate_reply(self, context: OpenAILLMContext):
        contents = []
        for msg in context.messages:
            role = msg.get("role")
            text = msg.get("content", "")
            if role in ("user", "assistant") and text:
                contents.append(
                    types.Content(
                        role="user" if role == "user" else "model",
                        parts=[types.Part.from_text(text=text)],
                    )
                )

        config = types.GenerateContentConfig(
            system_instruction=self._system_prompt + "\n\nLIVE OPEN SLOTS:\n" + await check_doctor_availability(),
            tools=GEMINI_TOOLS,
            temperature=0.2,
        )

        await self.push_frame(LLMFullResponseStartFrame())
        try:
            for _ in range(4):
                resp = None
                for model_name in self.MODELS:
                    try:
                        resp = await self._client.aio.models.generate_content(
                            model=model_name,
                            contents=contents,
                            config=config,
                        )
                        break
                    except Exception as e:
                        logger.warning(f"Gemini model {model_name} failed ({e}), trying next...")
                if resp is None:
                    raise RuntimeError("All Gemini fallback models failed.")

                candidate = next(iter(resp.candidates))
                contents.append(candidate.content)

                fn_calls = [p.function_call for p in candidate.content.parts if p.function_call]
                if fn_calls:
                    fn_responses = []
                    for fc in fn_calls:
                        result = await execute_tool(fc.name, dict(fc.args or {}))
                        fn_responses.append(
                            types.Part.from_function_response(name=fc.name, response=result)
                        )
                    contents.append(types.Content(role="user", parts=fn_responses))
                    continue

                reply_text = (resp.text or "").strip()
                if reply_text:
                    logger.info(f"Maya reply: {reply_text}")
                    await self.push_frame(TextFrame(text=reply_text))
                break
        except Exception as e:
            logger.error(f"Gemini LLM error: {e}")
            await self.push_frame(TextFrame(text="Sorry, I had a brief connection issue. Could you repeat that?"))
        finally:
            await self.push_frame(LLMFullResponseEndFrame())


async def run_websocket_bot(websocket):
    transport = FastAPIWebsocketTransport(
        websocket=websocket,
        params=FastAPIWebsocketParams(
            audio_out_enabled=True,
            add_wav_header=False,
            vad_enabled=True,
            vad_analyzer=SileroVADAnalyzer(params=VADParams(confidence=0.5, start_secs=0.1, stop_secs=0.45, min_volume=0.01)),
            vad_audio_passthrough=True,
            serializer=ProtobufFrameSerializer(),
        ),
    )

    stt = ElevenLabsScribeSTTService(api_key=os.getenv("ELEVENLABS_API_KEY"))
    llm = GeminiNativeLLMService(api_key=os.getenv("GEMINI_API_KEY"), system_prompt=SYSTEM_PROMPT)
    tts = ElevenLabsTTSService(
        api_key=os.getenv("ELEVENLABS_API_KEY"),
        voice_id=os.getenv("ELEVENLABS_VOICE_ID", "EXAVITQu4vr4xnSDxMaL"),
        model="eleven_flash_v2_5",
    )

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    context = OpenAILLMContext(messages)
    user_aggregator = LLMUserContextAggregator(context)
    assistant_aggregator = LLMAssistantContextAggregator(context)

    pipeline = Pipeline(
        [
            transport.input(),
            stt,
            TranscriptObserver("user"),
            user_aggregator,
            llm,
            TranscriptObserver("assistant"),
            tts,
            transport.output(),
            assistant_aggregator,
        ]
    )

    task = PipelineTask(
        pipeline,
        params=PipelineParams(allow_interruptions=False, enable_metrics=True),
    )

    broadcaster.active_task = task

    @transport.event_handler("on_client_connected")
    async def on_client_connected(transport, client):
        logger.info("Caller connected via WebSocket audio stream")
        await broadcaster.broadcast("CALL_STATUS", {"status": "connected"})
        greeting = "Hello, I am Maya from NexovAI Clinic. How can I help you with your appointment today?"
        messages.append({"role": "assistant", "content": greeting})
        await broadcaster.broadcast("TRANSCRIPT", {"role": "assistant", "text": greeting})
        await task.queue_frames([TTSSpeakFrame(text=greeting)])

    @transport.event_handler("on_client_disconnected")
    async def on_client_disconnected(transport, client):
        broadcaster.active_task = None
        logger.info("Caller disconnected")
        await broadcaster.broadcast("CALL_STATUS", {"status": "ended"})
        await task.queue_frames([EndFrame()])

    runner = PipelineRunner(handle_sigint=False)
    await runner.run(task)

