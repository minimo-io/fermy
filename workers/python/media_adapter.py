"""Fermy adapter for the upstream MIT-licensed media worker. Private runtime only."""
import base64
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

MODELS = {
    "kokoro": ("audio", {"tts"}),
    "qwen3-voice": ("audio", {"clone"}),
    "parakeet": ("audio", {"stt"}),
    "whisper": ("audio", {"stt"}),
    "ffmpeg-audio": ("audio", {"edit"}),
    "stable-audio": ("audio", {"music"}),
    "ltx-video": ("video", {"t2v", "i2v"}),
    "ffmpeg-video": ("video", {"edit"}),
}
SUFFIXES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
            "audio/wav": ".wav", "audio/mpeg": ".mp3", "audio/flac": ".flac",
            "audio/mp4": ".m4a", "video/mp4": ".mp4", "video/webm": ".webm"}

def write_progress(stage, step=None, total=None):
    target=os.environ.get("FERMY_PROGRESS_PATH")
    if not target: return
    state={"stage":stage}
    if step is not None and total is not None: state.update(step=step,total=total)
    path=Path(target)
    tmp=path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state))
    tmp.replace(path)

def run_image_command(args, steps, timeout=540):
    """Parse only numeric step counters; never retain raw provider output."""
    env={**os.environ,"HF_HUB_OFFLINE":"1","TRANSFORMERS_OFFLINE":"1"}
    proc=subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=env)
    def read():
        tail=b"";last=-1
        while True:
            chunk=os.read(proc.stdout.fileno(),4096)
            if not chunk: break
            # tqdm emits carriage returns and may split a counter across chunks.
            data=tail+chunk
            for match in re.finditer(rb"(?<![0-9])([0-9]{1,4})\s*/\s*([0-9]{1,4})(?![0-9])",data):
                step,total=map(int,match.groups())
                if total==steps and last<step<=total:
                    last=step;write_progress("denoising",step,total)
            tail=data[-32:]
    reader=threading.Thread(target=read,daemon=True);reader.start()
    try:
        if proc.wait(timeout=timeout)!=0: raise RuntimeError("Image command failed")
    except subprocess.TimeoutExpired:
        proc.kill();proc.wait();raise RuntimeError("Image command timed out")
    finally:
        reader.join(timeout=3)
        proc.stdout.close()


def enabled(model):
    return model in {x.strip() for x in os.environ.get("ENABLE_STUDIO_MEDIA", "").split(",")}

def number(value, low, high, integer=False):
    if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high or (integer and type(value) is not int):
        raise ValueError("Invalid numeric input")
    return value

def extract_assets(body, work):
    assets = {}
    total = 0
    values = body.get("attachments", [])
    if not isinstance(values, list) or len(values) > 10:
        raise ValueError("Invalid attachments")
    for a in values:
        if not isinstance(a, dict) or set(a) != {"id", "mime", "base64"} or a["mime"] not in SUFFIXES or not re.fullmatch(r"[0-9a-f-]{36}", a["id"]):
            raise ValueError("Invalid asset")
        raw = base64.b64decode(a["base64"], validate=True)
        total += len(raw)
        if not raw or len(raw)>20*1024*1024 or total>40*1024*1024 or a["id"] in assets:
            raise ValueError("Invalid asset size")
        path = work / ("asset-" + str(len(assets)) + SUFFIXES[a["mime"]])
        path.write_bytes(raw)
        kind = a["mime"].split("/")[0]
        if kind == "image":
            from PIL import Image
            with Image.open(path) as image:
                if image.width*image.height > 20_000_000:
                    raise ValueError("Image too large")
                image.verify()
        else:
            probe = subprocess.run(["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-show_entries", "stream=codec_type:format=duration", "-of", "json", str(path)], check=True, capture_output=True, timeout=20)
            metadata=json.loads(probe.stdout)
            kinds={x.get("codec_type") for x in metadata.get("streams",[])}
            if kind not in kinds or (kind=="audio" and "video" in kinds) or not 0<float(metadata["format"]["duration"])<=600:
                raise ValueError("Invalid media streams")
        assets[a["id"]] = (path, kind)
    return assets

def source(assets, id, kind):
    if id not in assets or assets[id][1]!=kind:
        raise ValueError("Wrong reference asset")
    return str(assets[id][0])

def run_media(body):
    model=body["model"]; data=body["input"]
    if model not in MODELS or body["modality"]!=MODELS[model][0] or not enabled(model):
        raise ValueError("Model disabled")
    op=data.get("operation")
    if op not in MODELS[model][1]:
        raise ValueError("Invalid operation")
    allowed={"operation","text","referenceText","voice","language","speed","start","duration","volume","normalize","mute","seed","steps","width","height","frames","fps","sourceId","soundtrackId"}
    if set(data)-allowed:
        raise ValueError("Invalid media option")
    p={"operation":op,"model":model}
    for key,maxlen in (("text",4000),("referenceText",4000),("voice",60),("language",20)):
        v=data.get(key,"")
        if not isinstance(v,str) or len(v)>maxlen: raise ValueError("Invalid text")
        p["reference_text" if key=="referenceText" else key]=v
    if op in {"tts","clone","music","i2v","t2v"} and not p["text"].strip(): raise ValueError("Text required")
    if op=="clone" and not p["reference_text"].strip(): raise ValueError("Reference transcript required")
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9 _()-]{0,59}",p["voice"]) or not re.fullmatch(r"[A-Za-z0-9_-]{1,20}",p["language"]): raise ValueError("Invalid voice or language")
    for key,low,high,default,integer in (("speed",.5,2,1,False),("start",0,600,0,False),("duration",.1,30 if op=="music" else 180,5,False),("volume",0,4,1,False),("seed",0,2147483647,0,True),("steps",1,100,20,True),("width",128,768,256,True),("height",128,768,256,True),("frames",9,121,25,True),("fps",8,30,24,True)):
        p[key]=number(data.get(key,default),low,high,integer)
    if p["width"]%32 or p["height"]%32 or (p["frames"]-1)%8: raise ValueError("Invalid dimensions")
    for name in ("normalize","mute"):
        p[name]=data.get(name,False)
        if type(p[name]) is not bool: raise ValueError("Invalid flag")
    if not model.startswith("ffmpeg-"):
        checkpoint=os.environ.get("STUDIO_MODEL_"+model.upper().replace("-","_"))
        if not checkpoint or not Path(checkpoint).is_dir(): raise ValueError("Local checkpoint unavailable")
        p["model_path"]=checkpoint
    with tempfile.TemporaryDirectory(prefix="fermy-media-") as tmp:
        work=Path(tmp); p["output_dir"]=str(work)
        assets=extract_assets(body,work)
        if op in {"stt","clone","edit","i2v"}: p["source_path"]=source(assets,data.get("sourceId"),"image" if op=="i2v" else MODELS[model][0])
        if data.get("soundtrackId"):
            if model!="ffmpeg-video" or p["mute"]: raise ValueError("Invalid soundtrack")
            p["soundtrack_path"]=source(assets,data["soundtrackId"],"audio")
        payload=work/"payload.json";payload.write_text(json.dumps(p))
        subprocess.run([sys.executable,str(Path(__file__).with_name("media_worker.py")),str(payload)],check=True,timeout=540,capture_output=True)
        result=json.loads((work/"result.json").read_text())
        if op=="stt":
            return {"transcript":{"text":result["text"],"segments":result.get("segments",[])}}
        output=work/("output.mp4" if MODELS[model][0]=="video" else "output.wav")
        if not output.is_file() or output.stat().st_size>20*1024*1024: raise ValueError("Output too large")
        if output.suffix==".wav":
            normalized=work/"normalized.wav"
            subprocess.run(["ffmpeg","-nostdin","-v","error","-protocol_whitelist","file","-i",str(output),"-t","180","-ac","1","-ar","16000","-c:a","pcm_s16le",str(normalized)],check=True,timeout=30,capture_output=True)
            return {"wav_base64":base64.b64encode(normalized.read_bytes()).decode("ascii")}
        probe=subprocess.run(["ffprobe","-v","error","-protocol_whitelist","file","-show_entries","format=duration","-of","json",str(output)],check=True,timeout=10,capture_output=True)
        ms=round(float(json.loads(probe.stdout)["format"]["duration"])*1000)
        return {"mp4_base64":base64.b64encode(output.read_bytes()).decode("ascii"),"video_ms":ms}

def mflux_references(body, data):
    model=body["model"]; ids=data.get("referenceIds",[])
    if model=="mflux-flux2-edit":
        if not enabled(model) or not 1<=len(ids)<=4: raise ValueError("Edit requires references")
    elif model=="mflux-flux2":
        if os.environ.get("ENABLE_MFLUX_FLUX2")!="true" or len(ids)!=1: raise ValueError("One reference required")
    else: raise ValueError("Unknown model")
    command=shutil.which("mflux-generate-flux2-edit" if model.endswith("-edit") else "mflux-generate-flux2")
    checkpoint=os.environ.get("MFLUX_FLUX2_MODEL_PATH")
    if not command or not checkpoint or not Path(checkpoint).is_dir(): raise ValueError("Local model unavailable")
    with tempfile.TemporaryDirectory(prefix="fermy-reference-") as tmp:
        work=Path(tmp); assets=extract_assets(body,work)
        paths=[source(assets,i,"image") for i in ids]
        output=work/"output.png"
        args=[command,"--model",checkpoint,"--base-model","flux2-klein-4b","--prompt="+data["prompt"],"--output",str(output),"--width",str(data["width"]),"--height",str(data["height"]),"--steps",str(data["steps"]),"--seed",str(data["seed"] if data["seed"] is not None else int.from_bytes(os.urandom(4),"big")%2**31)]
        if model.endswith("-edit"): args+=["--image-paths",*paths]
        else: args+=["--image",paths[0],str(number(data.get("strength",.75),0,1))]
        run_image_command(args,data["steps"])
        from PIL import Image
        with Image.open(output) as img:
            if img.size!=(data["width"],data["height"]): raise ValueError("Unexpected dimensions")
            img.convert("RGB").save(work/"safe.png","PNG")
        if (work/"safe.png").stat().st_size>20*1024*1024: raise ValueError("Output too large")
        return {"png_base64":base64.b64encode((work/"safe.png").read_bytes()).decode("ascii")}


IMAGE_MODELS={
    "mflux-flux3":(0,False), "mflux-flux3-edit":(10,True), "flux3":(10,False),
    "flux3-edit":(10,True), "flux1":(1,False), "qwen-image":(10,False),
    "moss-image":(0,False), "moss-image-edit":(1,True),
}

def run_image(body):
    model=body["model"];d=body["input"]
    if model not in IMAGE_MODELS or body.get("modality")!="image" or not enabled(model): raise ValueError("Image model unavailable")
    if not isinstance(d,dict) or set(d)-{"prompt","width","height","steps","seed","referenceIds","strength","cfg","negativePrompt","offload"}: raise ValueError("Invalid input")
    if not isinstance(d.get("prompt"),str) or not 1<=len(d["prompt"].strip())<=4000: raise ValueError("Invalid prompt")
    for key in ("width","height"):
        if number(d[key],256,1024,True)%16: raise ValueError("Invalid dimensions")
    number(d["steps"],1,100,True)
    if d["seed"] is not None: number(d["seed"],0,2147483647,True)
    ids=d.get("referenceIds",[]);maximum,required=IMAGE_MODELS[model]
    if not isinstance(ids,list) or len(ids)>maximum or (required and not ids): raise ValueError("Invalid references")
    if type(d.get("offload",False)) is not bool: raise ValueError("Invalid offload")
    strength=number(d.get("strength",.75),0,1)
    cfg=number(d.get("cfg",1 if model.startswith("flux") else 3),1,15)
    negative=d.get("negativePrompt","")
    if not isinstance(negative,str) or len(negative)>4000: raise ValueError("Invalid negative prompt")
    with tempfile.TemporaryDirectory(prefix="fermy-image-") as tmp:
        work=Path(tmp);assets=extract_assets(body,work);paths=[source(assets,i,"image") for i in ids];output=work/"output.png"
        seed=d["seed"] if d["seed"] is not None else int.from_bytes(os.urandom(4),"big")%2**31
        if model.startswith("mflux-"):
            command=shutil.which("mflux-generate-flux3-edit" if model.endswith("-edit") else "mflux-generate-flux3")
            checkpoint=os.environ.get("STUDIO_MODEL_MFLUX_FLUX3")
            if not command or not checkpoint or not Path(checkpoint).is_dir(): raise ValueError("Model unavailable")
            args=[command,"--model",checkpoint,"--base-model","flux3-image-klein","--prompt="+d["prompt"],"--output",str(output),"--width",str(d["width"]),"--height",str(d["height"]),"--steps",str(d["steps"]),"--seed",str(seed)]
            if paths: args+=["--image-paths",*paths]
        else:
            # Runtime files are explicitly configured and license-reviewed by the operator;
            # no automatic download, special LoRA, shell argument, or model path from clients.
            group=model.removesuffix("-edit").upper().replace("-","_")
            prefix="STUDIO_SD_"+group+"_"
            command=shutil.which("sd-cli")
            def configured(key):
                value=os.environ.get(prefix+key)
                if not value or not Path(value).is_file(): raise ValueError("Local model component unavailable")
                return value
            if not command: raise ValueError("sd-cli unavailable")
            args=[command,"--diffusion-model",configured("DIFFUSION"),"--vae",configured("VAE"),"-p",d["prompt"],"--steps",str(d["steps"]),"--cfg-scale",str(cfg),"--sampling-method","euler","-W",str(d["width"]),"-H",str(d["height"]),"--diffusion-fa","--vae-tiling","--seed",str(seed),"-o",str(output)]
            if group=="FLUX1": args+=["--clip_l",configured("CLIP"),"--t5xxl",configured("T5"),"--guidance","3.5"]
            else: args+=["--llm",configured("ENCODER")]
            if group=="MOSS_IMAGE":
                args+=["--tokenizer",configured("TOKENIZER"),"--scheduler","discrete","--flow-shift","5","--rng","cpu","--sampler-rng","cpu"]
                if model.endswith("-edit"): args+=["--llm_vision",configured("VISION")]
            if d.get("offload",model.endswith("-edit")): args+=["--offload-to-cpu"]
            if negative and group=="QWEN_IMAGE": args+=["-n",negative]
            if group=="FLUX1" and paths: args+=["--init-img",paths[0],"--strength",str(strength)]
            else:
                for path in paths: args+=["-r",path]
        run_image_command(args,d["steps"])
        from PIL import Image
        with Image.open(output) as image:
            if image.size!=(d["width"],d["height"]): raise ValueError("Unexpected output dimensions")
            image.convert("RGB").save(work/"safe.png","PNG")
        if (work/"safe.png").stat().st_size>20*1024*1024: raise ValueError("Output too large")
        return {"png_base64":base64.b64encode((work/"safe.png").read_bytes()).decode("ascii")}
