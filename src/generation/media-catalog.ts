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

export const additionalImages=[
 {id:'mflux-flux3',width:1024,height:1024,steps:16,maxRefs:0,required:false,capabilities:['text-to-image']},
 {id:'mflux-flux3-edit',width:1024,height:1024,steps:16,maxRefs:10,required:true,capabilities:['image-edit']},
 {id:'flux3',width:768,height:768,steps:8,maxRefs:10,required:false,capabilities:['text-to-image','image-edit','offload']},
 {id:'flux3-edit',width:1024,height:1024,steps:16,maxRefs:10,required:true,capabilities:['image-edit','offload']},
 {id:'flux1',width:768,height:768,steps:20,maxRefs:1,required:false,capabilities:['text-to-image','image-to-image','offload']},
 {id:'qwen-image',width:768,height:768,steps:20,maxRefs:10,required:false,capabilities:['text-to-image','image-edit','cfg','negative-prompt','offload']},
 {id:'moss-image',width:1024,height:1024,steps:30,maxRefs:0,required:false,capabilities:['text-to-image','cfg','offload']},
 {id:'moss-image-edit',width:512,height:512,steps:20,maxRefs:1,required:true,capabilities:['image-edit','cfg','offload']},
];
