"""Sage's voice service. Started and stopped by the app.

Listens on 127.0.0.1 only. Every request needs the random token the app made for this launch.
Text and audio are never written to disk or to the log.
"""
import argparse
import ctypes
import hmac
import io
import os
import sys
import threading
from pathlib import Path

import soundfile as sf
import torch
import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from engine import Cancelled, VoiceEngine
from reference import prepare

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, required=True)
parser.add_argument("--models", type=Path, required=True)
parser.add_argument("--model", default="multilingual")
parser.add_argument("--reference", type=Path, required=True)
args = parser.parse_args()

TOKEN = os.environ.pop("SAGE_VOICE_TOKEN", "")
if len(TOKEN) < 32:
    sys.exit("No token")



def run_at_full_speed() -> None:
    """Windows slows down programs without a window, most of all on battery. Speech can't wait."""

    class PowerThrottling(ctypes.Structure):
        _fields_ = [("Version", ctypes.c_ulong), ("ControlMask", ctypes.c_ulong), ("StateMask", ctypes.c_ulong)]

    kernel = ctypes.WinDLL("kernel32")
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    me = ctypes.c_void_p(kernel.GetCurrentProcess())
    # 1 = execution speed throttling, 4 = ignore timer resolution. State 0 turns both off.
    power = PowerThrottling(1, 1 | 4, 0)
    kernel.SetProcessInformation(me, 4, ctypes.byref(power), ctypes.sizeof(power))
    kernel.SetPriorityClass(me, 0x8000)  # above normal


run_at_full_speed()

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
state: dict = {"status": "starting", "detail": ""}
engine: VoiceEngine | None = None
# Goes up on every stop. Work that started before the stop gives up.
generation = 0
active: set[threading.Event] = set()
guard = threading.Lock()


@app.middleware("http")
async def check_token(request: Request, call_next):
    if not hmac.compare_digest(request.headers.get("x-sage-token", ""), TOKEN):
        return JSONResponse({"detail": "forbidden"}, 403)
    return await call_next(request)


class Speech(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    lang: str = Field(pattern="^(hi|en)$")
    speed: float = Field(1.0, ge=0.7, le=1.4)
    expressiveness: float = Field(0.5, ge=0.25, le=1.0)
    volume: float = Field(1.0, ge=0.3, le=1.0)
    quick: bool = False


class Reference(BaseModel):
    source: str = Field(max_length=1000)


def problem(error: Exception) -> str:
    if isinstance(error, torch.cuda.OutOfMemoryError) or "out of memory" in str(error).lower():
        torch.cuda.empty_cache()
        return "gpu-memory"
    if str(error) in ("no-gpu", "no-reference"):
        return str(error)
    return type(error).__name__


@app.get("/health")
def health():
    return state


@app.post("/speak")
def speak(body: Speech):
    if state["status"] != "ready" or engine is None:
        raise HTTPException(503, state["detail"] or "starting")
    cancel = threading.Event()
    with guard:
        active.add(cancel)
    try:
        wav, stats = engine.speak(
            body.text,
            body.lang,
            exaggeration=body.expressiveness,
            # Livelier speech runs faster. A lower guide value keeps the pace calm.
            cfg=0.5 if body.expressiveness <= 0.6 else 0.35,
            speed=body.speed,
            quick=body.quick,
            cancel=cancel,
        )
    except Cancelled:
        raise HTTPException(499, "cancelled") from None
    except Exception as error:
        raise HTTPException(500, problem(error)) from None
    finally:
        with guard:
            active.discard(cancel)
    out = io.BytesIO()
    sf.write(out, wav * body.volume, engine.sample_rate, format="WAV", subtype="PCM_16")
    return Response(out.getvalue(), media_type="audio/wav", headers={"x-sage-ms": str(int(stats["total_s"] * 1000))})


@app.post("/cancel")
def cancel_all():
    with guard:
        for event in active:
            event.set()
    return {"ok": True}


@app.post("/reference")
def replace_reference(body: Reference):
    """Cleans a new reference clip and switches to it. Keeps the old voice if anything fails."""
    if engine is None:
        raise HTTPException(503, "starting")
    fresh = args.reference.with_suffix(".new.wav")
    try:
        result = prepare(Path(body.source), fresh)
        if result["seconds"] < 5:
            raise HTTPException(422, "too-short")
        engine.set_reference(fresh)
        fresh.replace(args.reference)
        if state["status"] != "ready":
            warm_up()
            state.update(status="ready", detail="")
        return result
    except HTTPException:
        fresh.unlink(missing_ok=True)
        raise
    except Exception as error:
        fresh.unlink(missing_ok=True)
        if args.reference.exists():
            engine.set_reference(args.reference)
        raise HTTPException(422, problem(error)) from None


def warm_up() -> None:
    """The first sentence is slow while the GPU sets itself up, so say one nobody hears."""
    engine.speak("नमस्ते, मैं तैयार हूँ।", "hi")
    engine.speak("नमस्ते।", "hi", quick=True)


def load() -> None:
    global engine
    try:
        engine = VoiceEngine(args.models, args.model)
        if not args.reference.exists():
            state.update(status="no-reference", detail="no-reference")
            return
        engine.set_reference(args.reference)
        warm_up()
        state.update(status="ready", detail="", gpu_gb=round(torch.cuda.memory_reserved() / 1e9, 1))
    except Exception as error:
        state.update(status="error", detail=problem(error))
        print("load failed:", type(error).__name__, str(error)[:300], file=sys.stderr, flush=True)


def stop_with_parent() -> None:
    """The app holds the other end of stdin. When the app ends for any reason, so does this."""
    sys.stdin.buffer.read()
    os._exit(0)


if __name__ == "__main__":
    threading.Thread(target=stop_with_parent, daemon=True).start()
    threading.Thread(target=load, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning", access_log=False)
