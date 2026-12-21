# Private Python provider
The public application does not import model libraries. Run this optional FLUX.2 Klein CUDA adapter on an isolated inference host. Install compatible pinned PyTorch (matching CUDA) and Diffusers/Transformers/Accelerate/Safetensors in a dedicated venv; record their exact versions and approved checkpoint revision in the deployment manifest before activation. This adapter is a starting implementation, not GPU-validated.
Set `FLUX2_MODEL_PATH` to a locally downloaded, license-reviewed Klein snapshot; set `INFERENCE_WORKER_TOKEN` to the same secret used by Fermy's runner. Bind to a private interface via `WORKER_HOST` only if needed. Do not expose this port publicly. Configure timeout/concurrency, model provenance, safety controls and output retention before enabling public inference.
```sh
python server.py
```
The same private contract can wrap the existing Studio's mflux or sd.cpp runners. Their allowed arguments must be constructed from DTO parameters, never user-provided arbitrary flags.

### macOS Speech (upstream Studio engine)
On a private Apple host with installed System voices and FFmpeg, the provider can also run the existing Studio's text-to-speech workflow. Set ENABLE_MACOS_SPEECH=true on both the provider and Fermy. Do so only after a real-host acceptance run; this is disabled by default. The API accepts text, installed voice name and integer speed percentage. The provider uses temporary files, fixed subprocess arguments and time limits; the output is bounded mono PCM WAV. The Python provider may run without image dependencies when only speech is used. Audio duration is validated and separately metered in milliseconds.

### mflux FLUX.2 Klein (upstream Studio engine)
On an Apple Silicon inference host, install the upstream compatible pinned mflux build and Pillow. Configure a local approved FLUX.2 Klein 4B mflux checkpoint directory as MFLUX_FLUX2_MODEL_PATH on the provider; set ENABLE_MFLUX_FLUX2=true on both provider and app after real-host acceptance. Set ENABLE_FLUX2_CUDA=false on Fermy if no CUDA backend is attached. The canonical endpoint is /v1/generation/image/mflux-flux2. This adapter implements text-to-image only, with upstream 1024×1024 defaults and fixed typed CLI arguments. Reference-image and edit workflows remain pending.
