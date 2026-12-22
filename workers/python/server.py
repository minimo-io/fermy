"""Private inference runtime. No frontend, users, queues, DB access or billing."""
import importlib.util
import base64
import hmac
import io
import json
import os
import secrets
import threading
import signal
import sys
import uuid
import platform
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from model_management import ModelManagement, configured_models, approval
from media_adapter import MODELS, IMAGE_MODELS, run_image, run_media, mflux_references, run_image_command, write_progress

TOKEN = os.environ["INFERENCE_WORKER_TOKEN"]
if len(TOKEN) < 32:
    raise RuntimeError("Worker token must have at least 32 characters")
MODEL_PATH = os.environ.get("FLUX2_MODEL_PATH")  # approved local FLUX.2 Klein snapshot
LOCK = threading.Lock()
WEBP_LOCK = threading.Lock()
MANAGEMENT = ModelManagement(LOCK)
PIPELINE = None
ACTIVE = {}
ACTIVE_LOCK = threading.Lock()


def validate(body):
    if not isinstance(body, dict) or body.get("modality") != "image" or body.get("model") not in ("flux-2", "mflux-flux2", "mflux-flux2-edit"):
        raise ValueError("Unknown model")
    data = body.get("input")
    if not isinstance(data, dict) or not {"prompt", "width", "height", "steps", "seed"} <= set(data) or set(data)-{"prompt","width","height","steps","seed","referenceIds","strength"}:
        raise ValueError("Invalid input")
    if not isinstance(data["prompt"], str) or not 1 <= len(data["prompt"].strip()) <= 4000:
        raise ValueError("Invalid prompt")
    for name in ("width", "height"):
        if type(data[name]) is not int or not 256 <= data[name] <= 2048 or data[name] % 16:
            raise ValueError("Invalid dimensions")
    if type(data["steps"]) is not int or not 1 <= data["steps"] <= 200:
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
        run_image_command([command, "--model", checkpoint, "--base-model", "flux2-klein-4b",
                        "--prompt=" + data["prompt"], "--output", str(output),
                        "--width", str(data["width"]), "--height", str(data["height"]),
                        "--steps", str(data["steps"]), "--seed", str(seed)],
                       data["steps"])
        if output.stat().st_size > 6 * 1024 * 1024:
            raise RuntimeError("Image too large")
        with Image.open(output) as image:
            if image.size != (data["width"], data["height"]):
                raise RuntimeError("Unexpected image dimensions")
            buf = io.BytesIO()
            image.convert("RGB").save(buf, "PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
        if len(encoded) > 20*1024*1024*4//3+4:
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
    def on_step(_pipeline, step, _timestep, kwargs):
        write_progress("denoising",step+1,data["steps"])
        return kwargs
    with torch.inference_mode():
        output = PIPELINE(
            prompt=data["prompt"], width=data["width"], height=data["height"],
            num_inference_steps=data["steps"], callback_on_step_end=on_step, generator=torch.Generator(device="cuda").manual_seed(seed),
        ).images[0]
    buffer = io.BytesIO()
    output.save(buffer, format="PNG")
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    if len(encoded) > 20*1024*1024*4//3+4:
        raise RuntimeError("Output too large")
    return {"png_base64": encoded}


def execute(body):
    if body.get("model") in IMAGE_MODELS: return run_image(body)
    speech = body.get("modality") == "audio" and body.get("model") == "macos-speech"
    media = body.get("model") in MODELS
    data = body["input"] if media else validate_speech(body) if speech else validate(body)
    return run_media(body) if media else infer_speech(data) if speech else mflux_references(body,data) if body["model"]=="mflux-flux2-edit" or data.get("referenceIds") else infer_mflux(data) if body["model"]=="mflux-flux2" else infer(data)


def stop_process(proc):
    if proc.poll() is None:
        try: os.killpg(proc.pid,signal.SIGTERM)
        except ProcessLookupError: pass
        try: proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            try: os.killpg(proc.pid,signal.SIGKILL)
            except ProcessLookupError: pass
            proc.wait()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def respond(self, code, body):
        payload = json.dumps(body).encode()
        try:
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except (BrokenPipeError,ConnectionResetError):
            pass

    def authorized(self):
        return hmac.compare_digest(self.headers.get("Authorization", "").encode(), ("Bearer " + TOKEN).encode())

    def job_route(self, cancel=False):
        if not self.authorized(): return self.respond(401,{"error":"unauthorized"})
        match=re.fullmatch(r"/jobs/([0-9a-f-]{36})"+(r"/cancel" if cancel else ""),self.path)
        if not match: return self.respond(404,{"error":"not found"})
        with ACTIVE_LOCK:
            entry=ACTIVE.get(match[1])
            if not entry: return self.respond(404,{"error":"not found"})
            proc,progress=entry
            if cancel:
                stop_process(proc)
                return self.respond(200,{"status":"cancelled"})
            try: state=json.loads(progress.read_text())
            except (OSError,ValueError): state={"stage":"running"}
        return self.respond(200,state)

    @staticmethod
    def checkpoint_bytes(value):
        if not value:return 0
        try:
            path=Path(value)
            if path.is_file():return path.stat().st_size
            total=0
            for index,item in enumerate(path.rglob("*")):
                if index>=4096:break
                if item.is_file():total+=item.stat().st_size
            return total
        except OSError:return 0

    def do_GET(self):
        if self.path != "/management/status": return self.job_route()
        if not self.authorized(): return self.respond(401,{"error":"unauthorized"})
        names=configured_models()
        configured=[]
        for name,var in names.items():
            if name.startswith("ffmpeg-"): ready=bool(shutil.which("ffmpeg"))
            else:
                value=os.environ.get(var)
                ready=bool(value and Path(value).exists() and (Path(value).is_file() and Path(value).stat().st_size>0 or Path(value).is_dir() and any(Path(value).iterdir())))
            command={"mflux-flux2":"mflux-generate-flux2","mflux-flux2-edit":"mflux-generate-flux2-edit","mflux-flux3":"mflux-generate-flux3","mflux-flux3-edit":"mflux-generate-flux3-edit"}.get(name)
            ready=ready and (bool(shutil.which(command)) if command else True)
            if name in MODELS:ready=ready and bool(shutil.which("ffmpeg")) and bool(shutil.which("ffprobe"))
            requirements=({"flux-2":("torch","diffusers"),"kokoro":("mlx_audio","soundfile"),"qwen3-voice":("mlx_audio","soundfile"),"parakeet":("mlx_audio",),"whisper":("mlx_audio",),"stable-audio":("torch","diffusers","soundfile"),"ltx-video":("torch","diffusers")}).get(name,())
            ready=ready and all(importlib.util.find_spec(module) is not None for module in requirements)
            configured.append({"id":name,"local_checkpoint":ready,"ready":ready,"managed":approval(name) is not None,"bytes":self.checkpoint_bytes(os.environ.get(var)) if ready and not name.startswith("ffmpeg-") else 0})
        for name in IMAGE_MODELS:
            if name.startswith("mflux-"):continue
            group=name.removesuffix("-edit").upper().replace("-","_")
            keys=["DIFFUSION","VAE"]+ (["CLIP","T5"] if group=="FLUX1" else ["ENCODER"])
            if group=="MOSS_IMAGE":keys+=["TOKENIZER"]+(["VISION"] if name.endswith("-edit") else [])
            ready=all(Path(os.environ["STUDIO_SD_"+group+"_"+key]).is_file() if os.environ.get("STUDIO_SD_"+group+"_"+key) else False for key in keys)
            ready=ready and bool(shutil.which("sd-cli"))
            configured.append({"id":name,"local_checkpoint":ready,"ready":ready,"managed":False,"bytes":sum(self.checkpoint_bytes(os.environ.get("STUDIO_SD_"+group+"_"+key)) for key in keys) if ready else 0})
        configured.append({"id":"macos-speech","local_checkpoint":bool(shutil.which("say")),"ready":bool(shutil.which("say") and shutil.which("ffmpeg")),"managed":False})
        usage=shutil.disk_usage(os.environ.get("TMPDIR",tempfile.gettempdir()))
        with ACTIVE_LOCK: active=len(ACTIVE)
        return self.respond(200,{"platform":platform.system(),"architecture":platform.machine(),"cpu_count":os.cpu_count(),"active":active,"scratch_total_bytes":usage.total,"scratch_free_bytes":usage.free,"models":configured,"management":MANAGEMENT.status()})

    def webp(self):
        if not self.authorized(): return self.respond(401,{"error":"unauthorized"})
        try:
            size=int(self.headers.get("Content-Length","0"))
            if not 0<size<=29*1024*1024: raise ValueError()
        except ValueError: return self.respond(400,{"error":"invalid input"})
        if not WEBP_LOCK.acquire(blocking=False): return self.respond(429,{"error":"converter busy"})
        try:
            with tempfile.TemporaryDirectory(prefix="fermy-webp-") as tmp:
                req=Path(tmp)/"request.json";out=Path(tmp)/"result.json"
                req.write_bytes(self.rfile.read(size))
                subprocess.run([sys.executable,str(Path(__file__).with_name("webp_adapter.py")),str(req),str(out)],check=True,timeout=45,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                if out.stat().st_size>29*1024*1024: raise ValueError()
                return self.respond(200,json.loads(out.read_text()))
        except Exception: return self.respond(400,{"error":"conversion failed"})
        finally: WEBP_LOCK.release()

    def do_POST(self):
        if self.path=="/tools/webp":return self.webp()
        managed=re.fullmatch(r"/management/models/([a-z0-9-]+)/(install|delete)",self.path)
        if managed:
            if not self.authorized():return self.respond(401,{"error":"unauthorized"})
            code,result=MANAGEMENT.start(*managed.groups())
            return self.respond(code,result)
        if self.path.startswith("/jobs/"): return self.job_route(True)
        if self.path != "/infer": return self.respond(404, {"error": "not found"})
        if not self.authorized(): return self.respond(401, {"error": "unauthorized"})
        try:
            size=int(self.headers.get("Content-Length","0"))
            if not 0<size<=57*1024*1024: raise ValueError("Body too large")
            body=json.loads(self.rfile.read(size));job_id=str(uuid.UUID(body["job_id"]))
            if job_id!=body["job_id"]: raise ValueError("Invalid ID")
            if body.get("model") not in MODELS and body.get("model") not in IMAGE_MODELS:
                if body.get("model")=="macos-speech": validate_speech(body)
                else: validate(body)
        except (ValueError,TypeError,KeyError): return self.respond(400,{"error":"invalid input"})
        if not LOCK.acquire(blocking=False): return self.respond(429,{"error":"worker busy"})
        try:
            with tempfile.TemporaryDirectory(prefix="fermy-job-") as tmp:
                work=Path(tmp);request=work/"request.json";result=work/"result.json";progress=work/"progress.json"
                request.write_text(json.dumps(body))
                progress.write_text('{"stage":"preparing"}')
                env={**os.environ,"FERMY_PROGRESS_PATH":str(progress)}
                proc=subprocess.Popen([sys.executable,str(Path(__file__).resolve()),"--job",str(request),str(result)],env=env,start_new_session=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                with ACTIVE_LOCK: ACTIVE[job_id]=(proc,progress)
                try:
                    if proc.wait(timeout=570)!=0: return self.respond(503,{"error":"inference interrupted or failed"})
                    if result.stat().st_size>29*1024*1024: raise ValueError("Output too large")
                    return self.respond(200,json.loads(result.read_text()))
                finally:
                    stop_process(proc)
                    with ACTIVE_LOCK: ACTIVE.pop(job_id,None)
        except Exception: return self.respond(503,{"error":"inference unavailable"})
        finally: LOCK.release()


if __name__ == "__main__":
    if len(sys.argv)==4 and sys.argv[1]=="--job":
        progress=Path(os.environ["FERMY_PROGRESS_PATH"])
        progress.write_text('{"stage":"running"}')
        output=execute(json.loads(Path(sys.argv[2]).read_text()))
        if "png_base64" in output:
            from PIL import Image
            with Image.open(io.BytesIO(base64.b64decode(output["png_base64"]))) as image:
                image.thumbnail((384,384))
                thumb=io.BytesIO();image.convert("RGB").save(thumb,format="WEBP",quality=80)
                if thumb.tell()<=256*1024:output["thumbnail_base64"]=base64.b64encode(thumb.getvalue()).decode("ascii")
        progress.write_text('{"stage":"saving"}')
        Path(sys.argv[3]).write_text(json.dumps(output))
    else:
        server=ThreadingHTTPServer((os.environ.get("WORKER_HOST","127.0.0.1"),int(os.environ.get("WORKER_PORT","8091"))),Handler)
        server.serve_forever()
