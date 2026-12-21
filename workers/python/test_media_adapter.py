"""Real CPU FFmpeg acceptance; no downloaded neural weights."""
import base64
import io
import os
import unittest
import wave
from media_adapter import run_media

class MediaTests(unittest.TestCase):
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
