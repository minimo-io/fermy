#!/usr/bin/env python3
"""One job per process: releasing the process releases all model memory."""
import json
import os
import re
from pathlib import Path
import subprocess
import sys


def run(command):
    subprocess.run(command, check=True)


def progress(label):
    print(label, flush=True)
    path=os.environ.get("FERMY_PROGRESS_PATH")
    if path:
        step=re.fullmatch(r"Denoising (\d+)/(\d+)", label)
        state={"stage":"denoising","step":int(step[1]),"total":int(step[2])} if step else {"stage":"speech" if label=="Saved a speech segment" else "saving" if label=="Output saved" else "running"}
        target=Path(path); temp=target.with_suffix(".tmp");temp.write_text(json.dumps(state));temp.replace(target)


def main():
    p = json.loads(Path(sys.argv[1]).read_text())
    work = Path(p["output_dir"])
    model, operation = p["model"], p["operation"]
    result = {}
    output = work / ("output.mp4" if model in ("ltx-video", "ffmpeg-video") else "output.wav")
    progress("Preparing " + model)
    if model == "macos-speech":
        text = work / "script.txt"
        text.write_text(p["text"])
        raw = work / "speech.aiff"
        run(["/usr/bin/say", "-v", p["voice"], "-r", str(round(175 * p["speed"])), "-f", str(text), "-o", str(raw)])
        run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-i", str(raw), "-c:a", "pcm_s16le", str(output)])
    elif model.startswith("ffmpeg-"):
        command = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-ss", str(p["start"]), "-i", p["source_path"]]
        if model == "ffmpeg-video":
            if p.get("soundtrack_path"):
                command += ["-protocol_whitelist", "file", "-i", p["soundtrack_path"], "-map", "0:v:0", "-map", "1:a:0", "-shortest"]
            command += ["-t", str(p["duration"]), "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
            command += ["-an"] if p["mute"] else ["-c:a", "aac"]
        else:
            filters = ["volume=" + str(p["volume"])]
            if p["normalize"]:
                filters.append("loudnorm")
            command += ["-t", str(p["duration"]), "-vn", "-af", ",".join(filters), "-c:a", "pcm_s16le"]
        run(command + [str(output)])
    elif model in ("kokoro", "qwen3-voice"):
        import numpy as np
        import soundfile as sf
        from mlx_audio.tts.utils import load_model
        speech = load_model(p["model_path"])
        args = dict(text=p["text"], speed=p["speed"], lang_code=p["language"])
        if operation == "clone":
            args.update(ref_audio=p["source_path"], ref_text=p["reference_text"])
        else:
            args["voice"] = p["voice"]
        sample_rate = None
        with sf.SoundFile(str(output), mode="w", samplerate=24000, channels=1, subtype="PCM_16") as target:
            # The supported Kokoro and Qwen3 models both emit 24 kHz.
            for chunk in speech.generate(**args):
                sample_rate = chunk.sample_rate
                if sample_rate != 24000:
                    raise RuntimeError("Unexpected sample rate from the speech model")
                target.write(np.asarray(chunk.audio).reshape(-1))
                progress("Saved a speech segment")
        if sample_rate is None:
            raise RuntimeError("Speech model produced no audio")
    elif model in ("parakeet", "whisper"):
        from mlx_audio.stt.utils import load
        raw = work / "input.wav"
        run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-i", p["source_path"], "-vn", "-ar", "16000", "-ac", "1", str(raw)])
        speech = load(p["model_path"])
        transcript = speech.generate(str(raw))
        result["text"] = transcript.text
        result["segments"] = []
        for segment in getattr(transcript, "sentences", None) or getattr(transcript, "segments", None) or []:
            if isinstance(segment, dict):
                result["segments"].append({key: segment.get(key) for key in ("start", "end", "text")})
            else:
                result["segments"].append({key: getattr(segment, key, None) for key in ("start", "end", "text")})
    elif model in ("ltx-video", "stable-audio"):
        import torch
        device = "mps" if torch.backends.mps.is_available() else "cpu"
        generator = torch.Generator("cpu").manual_seed(p["seed"])
        if model == "ltx-video":
            from diffusers import LTXPipeline, LTXImageToVideoPipeline
            from diffusers.utils import export_to_video, load_image
            cls = LTXImageToVideoPipeline if operation == "i2v" else LTXPipeline
            pipe = cls.from_pretrained(p["model_path"], torch_dtype=torch.bfloat16 if device == "mps" else torch.float32, local_files_only=True)
            pipe.to(device)
            pipe.vae.enable_tiling()
            def step(_pipe, index, _timestep, values):
                progress(f"Denoising {index + 1}/{p['steps']}")
                return values
            args = dict(prompt=p["text"], width=p["width"], height=p["height"], num_frames=p["frames"],
                        frame_rate=p["fps"], num_inference_steps=p["steps"], generator=generator,
                        callback_on_step_end=step)
            if operation == "i2v":
                args["image"] = load_image(p["source_path"])
            frames = pipe(**args).frames[0]
            export_to_video(frames, str(output), fps=p["fps"])
        else:
            import soundfile as sf
            from diffusers import StableAudioPipeline
            pipe = StableAudioPipeline.from_pretrained(p["model_path"], torch_dtype=torch.float32, local_files_only=True).to(device)
            audio = pipe(p["text"], num_inference_steps=p["steps"], audio_end_in_s=p["duration"], generator=generator).audios[0]
            sf.write(str(output), audio.T.float().cpu().numpy(), pipe.vae.sampling_rate, subtype="PCM_16")
    else:
        raise ValueError("Unknown worker")
    if output.exists():
        result["file"] = output.name
    (work / "result.json").write_text(json.dumps(result, ensure_ascii=False))
    progress("Output saved")


if __name__ == "__main__":
    main()

