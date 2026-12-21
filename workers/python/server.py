"""Private inference runtime. No frontend, users, queues, DB access or billing."""
import base64
import hmac
import io
import json
import os
import secrets
import threading
import platform
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ["INFERENCE_WORKER_TOKEN"]
if len(TOKEN) < 32:
    raise RuntimeError("Worker token must have at least 32 characters")
MODEL_PATH = os.environ.get("FLUX2_MODEL_PATH")  # approved local FLUX.2 Klein snapshot
LOCK = threading.Lock()
PIPELINE = None


def validate(body):
    if not isinstance(body, dict) or body.get("modality") != "image" or body.get("model") not in ("flux-2", "mflux-flux2"):
        raise ValueError("Unknown model")
    data = body.get("input")
    if not isinstance(data, dict) or set(data) != {"prompt", "width", "height", "steps", "seed"}:
        raise ValueError("Invalid input")
    if not isinstance(data["prompt"], str) or not 1 <= len(data["prompt"].strip()) <= 4000:
        raise ValueError("Invalid prompt")
    for name in ("width", "height"):
        if type(data[name]) is not int or not 256 <= data[name] <= 1024 or data[name] % 16:
            raise ValueError("Invalid dimensions")
    if type(data["steps"]) is not int or not 1 <= data["steps"] <= 30:
        raise ValueError("Invalid steps")
    if data["seed"] is not None and (type(data["seed"]) is not int or not 0 <= data["seed"] <= 2147483647):
        raise ValueError("Invalid seed")
    return data


def validate_speech(body):
    data = body.get("input")
    if not isinstance(data, dict) or set(data) != {"text", "voice", "speedPercent"}:
        raise ValueError("Invalid speech input")
    if not isinstance(data["text"], str) or not 1 <= len(data["text"].strip()) <= 1000:
        raise ValueError("Invalid text")
    if not isinstance(data["voice"], str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9 _()-]{0,59}", data["voice"]):
        raise ValueError("Invalid voice")
    if type(data["speedPercent"]) is not int or not 50 <= data["speedPercent"] <= 200:
        raise ValueError("Invalid speed")
    return data


def infer_speech(data):
    # Port of upstream scripts/media_worker.py macOS Speech workflow.
    if platform.system() != "Darwin" or os.environ.get("ENABLE_MACOS_SPEECH") != "true":
        raise RuntimeError("macOS speech disabled")
    with tempfile.TemporaryDirectory(prefix="fermy-speech-") as tmp:
        work = Path(tmp)
        text, raw, output = work / "script.txt", work / "speech.aiff", work / "output.wav"
        text.write_text(data["text"], encoding="utf-8")
        subprocess.run(["/usr/bin/say", "-v", data["voice"], "-r",
                        str(round(175 * data["speedPercent"] / 100)), "-f", str(text), "-o", str(raw)],
                       check=True, timeout=90, capture_output=True)
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(raw),
                        "-t", "180", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(output)],
                       check=True, timeout=30, capture_output=True)
        if output.stat().st_size > 6 * 1024 * 1024:
            raise RuntimeError("Audio too large")
        return {"wav_base64": base64.b64encode(output.read_bytes()).decode("ascii")}


def infer_mflux(data):
    # Upstream mflux FLUX.2 text-to-image adapter, with fixed typed arguments.
    if os.environ.get("ENABLE_MFLUX_FLUX2") != "true" or platform.system() != "Darwin":
        raise RuntimeError("mflux disabled")
    command = shutil.which("mflux-generate-flux2")
    checkpoint = os.environ.get("MFLUX_FLUX2_MODEL_PATH")
    if not command or not checkpoint or not Path(checkpoint).is_dir():
        raise RuntimeError("mflux checkpoint or executable unavailable")
    from PIL import Image
    with tempfile.TemporaryDirectory(prefix="fermy-mflux-") as tmp:
        output = Path(tmp) / "output.png"
        seed = data["seed"] if data["seed"] is not None else secrets.randbelow(2**31)
        subprocess.run([command, "--model", checkpoint, "--base-model", "flux2-klein-4b",
                        "--prompt=" + data["prompt"], "--output", str(output),
                        "--width", str(data["width"]), "--height", str(data["height"]),
                        "--steps", str(data["steps"]), "--seed", str(seed)],
                       check=True, timeout=540, capture_output=True)
        if output.stat().st_size > 6 * 1024 * 1024:
            raise RuntimeError("Image too large")
        with Image.open(output) as image:
            if image.size != (data["width"], data["height"]):
                raise RuntimeError("Unexpected image dimensions")
            buf = io.BytesIO()
            image.convert("RGB").save(buf, "PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
        if len(encoded) > 7_500_000:
            raise RuntimeError("Output too large")
        return {"png_base64": encoded}


def infer(data):
    global PIPELINE
    import torch
    from diffusers import Flux2KleinPipeline

    if PIPELINE is None:
        if not MODEL_PATH:
            raise RuntimeError("Image checkpoint not configured")
        if not torch.cuda.is_available():
            raise RuntimeError("This provider requires CUDA")
        PIPELINE = Flux2KleinPipeline.from_pretrained(
            MODEL_PATH, torch_dtype=torch.bfloat16, local_files_only=True
        ).to("cuda")
    seed = data["seed"] if data["seed"] is not None else secrets.randbelow(2**31)
    with torch.inference_mode():
        output = PIPELINE(
            prompt=data["prompt"], width=data["width"], height=data["height"],
            num_inference_steps=data["steps"], generator=torch.Generator(device="cuda").manual_seed(seed),
        ).images[0]
    buffer = io.BytesIO()
    output.save(buffer, format="PNG")
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    if len(encoded) > 7_500_000:
        raise RuntimeError("Output too large")
    return {"png_base64": encoded}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def respond(self, code, body):
        payload = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        if self.path != "/infer":
            return self.respond(404, {"error": "not found"})
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), ("Bearer " + TOKEN).encode()):
            return self.respond(401, {"error": "unauthorized"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 65536:
                raise ValueError("Body too large")
            body = json.loads(self.rfile.read(size))
            speech = isinstance(body, dict) and body.get("modality") == "audio" and body.get("model") == "macos-speech"
            data = validate_speech(body) if speech else validate(body)
        except (ValueError, TypeError, KeyError):
            return self.respond(400, {"error": "invalid input"})
        if not LOCK.acquire(blocking=False):
            return self.respond(429, {"error": "worker busy"})
        try:
            result = infer_speech(data) if speech else infer_mflux(data) if body["model"] == "mflux-flux2" else infer(data)
        except Exception:
            return self.respond(503, {"error": "inference unavailable"})
        finally:
            LOCK.release()
        return self.respond(200, result)


if __name__ == "__main__":
    server = ThreadingHTTPServer((os.environ.get("WORKER_HOST", "127.0.0.1"), int(os.environ.get("WORKER_PORT", "8091"))), Handler)
    server.serve_forever()
