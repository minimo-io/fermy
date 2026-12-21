export const mediaModels=[
  {id:'kokoro',modality:'audio',operations:['tts'],checkpoint:'mlx-community/Kokoro-82M-bf16'},
  {id:'qwen3-voice',modality:'audio',operations:['clone'],checkpoint:'mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16'},
  {id:'parakeet',modality:'audio',operations:['stt'],checkpoint:'mlx-community/parakeet-tdt-0.6b-v3'},
  {id:'whisper',modality:'audio',operations:['stt'],checkpoint:'mlx-community/whisper-large-v3-turbo-asr-fp16'},
  {id:'ffmpeg-audio',modality:'audio',operations:['edit'],checkpoint:null},
  {id:'stable-audio',modality:'audio',operations:['music'],checkpoint:'stabilityai/stable-audio-open-1.0'},
  {id:'ltx-video',modality:'video',operations:['i2v','t2v'],checkpoint:'Lightricks/LTX-Video'},
  {id:'ffmpeg-video',modality:'video',operations:['edit'],checkpoint:null},
];
export const mediaEnabled=(id:string)=>process.env.ENABLE_STUDIO_MEDIA?.split(',').map(s=>s.trim()).includes(id)??false;
