"""Bounded, single-image WebP conversion for the private worker."""
import base64
import io
from PIL import Image, ImageOps

MAX_BYTES=20*1024*1024
MAX_PIXELS=40_000_000

def convert(body):
    if not isinstance(body,dict) or set(body)!={"base64","mode","quality"}:
        raise ValueError("Invalid conversion")
    mode=body["mode"];quality=body["quality"]
    if mode not in ("lossless","lossy","auto") or type(quality) is not int or not 1<=quality<=100:
        raise ValueError("Invalid settings")
    raw=base64.b64decode(body["base64"],validate=True)
    if not 0<len(raw)<=MAX_BYTES: raise ValueError("Invalid size")
    with Image.open(io.BytesIO(raw),formats=["PNG","JPEG","WEBP"]) as img:
        if img.width*img.height>MAX_PIXELS or getattr(img,"n_frames",1)!=1:
            raise ValueError("Only bounded still images are supported")
        image=ImageOps.exif_transpose(img).convert("RGBA" if "A" in img.getbands() or "transparency" in img.info else "RGB")
        candidates=[]
        for variant in (("lossless","lossy") if mode=="auto" else (mode,)):
            out=io.BytesIO()
            image.save(out,format="WEBP",lossless=variant=="lossless",quality=quality if variant=="lossy" else 80,method=4,exact=True)
            if out.tell()<=MAX_BYTES:candidates.append((out.getvalue(),variant))
        if not candidates: raise ValueError("Output exceeds limit")
        result,variant=min(candidates,key=lambda x:len(x[0]))
        return {"base64":base64.b64encode(result).decode("ascii"),"mode":variant}

if __name__=="__main__":
    import sys,json
    from pathlib import Path
    Path(sys.argv[2]).write_text(json.dumps(convert(json.loads(Path(sys.argv[1]).read_text()))))
