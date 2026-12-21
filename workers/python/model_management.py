"""Operator-approved, private checkpoint lifecycle. Never accepts a caller's path or repository."""
import os
import re
import shutil
import tempfile
import threading
from pathlib import Path

def configured_models():
    from media_adapter import MODELS
    result={"flux-2":"FLUX2_MODEL_PATH","mflux-flux2":"MFLUX_FLUX2_MODEL_PATH","mflux-flux2-edit":"MFLUX_FLUX2_MODEL_PATH"}
    result.update({name:"STUDIO_MODEL_"+name.upper().replace("-","_") for name in MODELS})
    result.update({"mflux-flux3":"STUDIO_MODEL_MFLUX_FLUX3","mflux-flux3-edit":"STUDIO_MODEL_MFLUX_FLUX3"})
    return result

def approval(model):
    name=configured_models().get(model)
    root_cfg=os.environ.get("STUDIO_MANAGED_MODELS_ROOT")
    if not name or not root_cfg or model in ("mflux-flux2-edit","mflux-flux3-edit") or model.startswith("ffmpeg-"):return None
    root=Path(root_cfg)
    if not root.is_absolute() or root.is_symlink() or not root.is_dir():return None
    root=root.resolve()
    slug=model.upper().replace("-","_")
    repo=os.environ.get("STUDIO_MANAGED_REPO_"+slug,"")
    revision=os.environ.get("STUDIO_MANAGED_REVISION_"+slug,"")
    target=root/model
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+",repo) or not re.fullmatch(r"[a-f0-9]{40}",revision):return None
    if os.environ.get(name)!=str(target) or target.is_symlink():return None
    return root,target,repo,revision

class ModelManagement:
    def __init__(self, inference_lock):
        self.lock=inference_lock
        self.state_lock=threading.Lock()
        self.state=None

    def status(self):
        with self.state_lock:return dict(self.state) if self.state else None

    def start(self,model,action):
        approved=approval(model)
        if not approved or action not in ("install","delete"):return 400,{"error":"model not approved for management"}
        if not self.lock.acquire(blocking=False):return 409,{"error":"runtime busy"}
        with self.state_lock:self.state={"model":model,"action":action,"status":"running"}
        def operation():
            root,target,repo,revision=approved
            staging=None
            outcome="failed"
            try:
                if target.is_symlink():raise ValueError("Invalid target")
                if action=="install":
                    if target.exists():raise ValueError("Already installed")
                    from huggingface_hub import snapshot_download
                    staging=Path(tempfile.mkdtemp(prefix=".fermy-install-",dir=root))
                    snapshot_download(repo_id=repo,revision=revision,local_dir=str(staging),token=os.environ.get("HF_TOKEN") or False)
                    if target.exists() or target.is_symlink():raise ValueError("Target already exists")
                    staging.rename(target)
                else:
                    if not target.is_dir() or target.is_symlink():raise ValueError("Not installed")
                    shutil.rmtree(target)
                outcome="succeeded"
            except Exception:pass
            finally:
                if staging and staging.exists():shutil.rmtree(staging,ignore_errors=True)
                with self.state_lock:self.state={"model":model,"action":action,"status":outcome}
                self.lock.release()
        threading.Thread(target=operation,daemon=True).start()
        return 202,{"model":model,"action":action,"status":"running"}
