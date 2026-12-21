import os
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path
from unittest.mock import patch
from model_management import ModelManagement, approval

class ManagementTest(unittest.TestCase):
    def test_approved_install_delete_and_lock(self):
        with tempfile.TemporaryDirectory() as root:
            model=Path(root)/"flux-2"
            env={"STUDIO_MANAGED_MODELS_ROOT":root,"FLUX2_MODEL_PATH":str(model),
                 "STUDIO_MANAGED_REPO_FLUX_2":"reviewed/model","STUDIO_MANAGED_REVISION_FLUX_2":"a"*40}
            with patch.dict(os.environ,env,clear=True):
                fake=types.SimpleNamespace(snapshot_download=lambda **kwargs: (Path(kwargs["local_dir"])/"weights").write_text("fixture"))
                lock=threading.Lock(); manager=ModelManagement(lock)
                with patch.dict(sys.modules,{"huggingface_hub":fake}):
                    self.assertIsNone(approval("../outside"))
                    self.assertEqual(manager.start("unknown","delete")[0],400)
                    lock.acquire()
                    self.assertEqual(manager.start("flux-2","install")[0],409)
                    lock.release()
                    self.assertEqual(manager.start("flux-2","install")[0],202)
                    self.wait_for(manager,lock)
                    self.assertEqual(manager.status()["status"],"succeeded")
                    self.assertTrue((model/"weights").is_file())
                    self.assertEqual(manager.start("flux-2","delete")[0],202)
                    self.wait_for(manager,lock)
                    self.assertFalse(model.exists())
                    self.assertEqual(manager.status()["status"],"succeeded")

    def wait_for(self,manager,lock):
        for _ in range(100):
            if manager.status()["status"]!="running" and not lock.locked():return
            time.sleep(.01)
        self.fail("operation timed out")

if __name__=="__main__":unittest.main()
