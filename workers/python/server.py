"""Private inference runtime. No frontend, users, queues, DB access or billing."""
import base64
import hmac
import io
import json
import os
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ["INFERENCE_WORKER_TOKEN"]
if len(TOKEN) < 32:
    raise RuntimeError("Worker token must have at least 32 characters")
MODEL_PATH = os.environ["FLUX2_MODEL_PATH"]  # approved local FLUX.2 Klein snapshot
LOCK = threading.Lock()
PIPELINE = None


def validate(body):
    if not isinstance(body, dict) or body.get("modality") != "image" or body.get("model") != "flux-2":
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


def infer(data):
    global PIPELINE
    import torch
    from diffusers import Flux2KleinPipeline

    if PIPELINE is None:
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
            data = validate(json.loads(self.rfile.read(size)))
        except (ValueError, TypeError, KeyError):
            return self.respond(400, {"error": "invalid input"})
        if not LOCK.acquire(blocking=False):
            return self.respond(429, {"error": "worker busy"})
        try:
            result = infer(data)
        except Exception:
            return self.respond(503, {"error": "inference unavailable"})
        finally:
            LOCK.release()
        return self.respond(200, result)


if __name__ == "__main__":
    server = ThreadingHTTPServer((os.environ.get("WORKER_HOST", "127.0.0.1"), int(os.environ.get("WORKER_PORT", "8091"))), Handler)
    server.serve_forever()
