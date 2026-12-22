"""Real CPU FFmpeg acceptance; no downloaded neural weights."""
import base64
import io
import os
import unittest
import wave
import tempfile
import sys
import json
from pathlib import Path
from unittest.mock import patch
from media_adapter import run_media, run_image_command, mflux_references

class MediaTests(unittest.TestCase):
    def test_real_command_step_reporting(self):
        with tempfile.TemporaryDirectory() as tmp:
            progress=Path(tmp)/"progress.json"
            with patch.dict(os.environ,{"FERMY_PROGRESS_PATH":str(progress)}):
                run_image_command([sys.executable,"-c","print('1/4\\r2/4\\r4/4')"],4)
                self.assertEqual(json.loads(progress.read_text()),{"stage":"denoising","step":4,"total":4})
                with self.assertRaises(RuntimeError):
                    run_image_command([sys.executable,"-c","raise SystemExit(1)"],4)
    def test_mflux_native_reference_command(self):
        data={"prompt":"fixture","width":768,"height":768,"steps":4,"seed":7,"strength":.65,"referenceIds":["fixture"]}
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{"MFLUX_FLUX2_MODEL_PATH":tmp,"ENABLE_MFLUX_FLUX2":"true","ENABLE_STUDIO_MEDIA":"mflux-flux2-edit"}), patch("media_adapter.shutil.which",side_effect=lambda x:x), patch("media_adapter.extract_assets",return_value={}), patch("media_adapter.source",return_value="/fixture/ref.png"), patch("media_adapter.run_image_command",side_effect=RuntimeError("fixture stops before inference")) as run:
            with self.assertRaises(RuntimeError): mflux_references({"model":"mflux-flux2"},data)
            args,steps=run.call_args.args
            self.assertEqual(args[0],"mflux-generate-flux2")
            self.assertEqual(args[-3:],["--image","/fixture/ref.png","0.65"])
            self.assertEqual(steps,4)
            with self.assertRaises(RuntimeError): mflux_references({"model":"mflux-flux2-edit"},data)
            args,steps=run.call_args.args
            self.assertEqual(args[0],"mflux-generate-flux2-edit")
            self.assertEqual(args[-2:],["--image-paths","/fixture/ref.png"])
    def test_trim_audio(self):
        os.environ["ENABLE_STUDIO_MEDIA"]="ffmpeg-audio"
        out=io.BytesIO()
        with wave.open(out,"wb") as wav:
            wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(16000)
            wav.writeframes(b"\x00\x00"*16000)
        id="12345678-1234-4234-8234-123456789abc"
        body={"model":"ffmpeg-audio","modality":"audio","input":{"operation":"edit","sourceId":id,"duration":.5,"voice":"af_heart","language":"a"},"attachments":[{"id":id,"mime":"audio/wav","base64":base64.b64encode(out.getvalue()).decode()}]}
        result=run_media(body)
        with wave.open(io.BytesIO(base64.b64decode(result["wav_base64"])),"rb") as wav:
            self.assertEqual(wav.getframerate(),16000)
            self.assertEqual(wav.getnframes(),8000)
        body["input"]["sourceId"]="another"
        with self.assertRaises(ValueError): run_media(body)

if __name__=="__main__": unittest.main()
