import base64
import io
import unittest
from PIL import Image
from webp_adapter import convert

class WebpTests(unittest.TestCase):
    def test_lossless_and_auto(self):
        image=Image.new("RGBA",(32,32),(9,130,240,127))
        raw=io.BytesIO();image.save(raw,format="PNG")
        body={"base64":base64.b64encode(raw.getvalue()).decode(),"mode":"lossless","quality":85}
        result=convert(body)
        with Image.open(io.BytesIO(base64.b64decode(result["base64"]))) as output:
            self.assertEqual(output.format,"WEBP")
            self.assertEqual(output.convert("RGBA").tobytes(),image.tobytes())
        self.assertEqual(result["mode"],"lossless")
        auto=convert({**body,"mode":"auto"})
        self.assertLessEqual(len(auto["base64"]),len(result["base64"]))
        with self.assertRaises(ValueError):convert({**body,"quality":0})
        with self.assertRaises(Exception):convert({**body,"base64":"invalid"})
