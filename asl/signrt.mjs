// Sign-word recognition runtime: ONNX model + MediaPipe Holistic tracker.
// Pipeline, features and model are from GestureSign (MIT, Shashank Yadav); model trained on
// Google's Isolated Sign Language Recognition dataset (CC BY 4.0).
import {Recognizer, assembleFrame, LM} from './signcore.mjs';

const ORT_BASE='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MP_BASE='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/';
const HOLISTIC='https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task';
const here=p=>new URL(p,import.meta.url).href;

export async function loadSigns(){
  const ort=await import(ORT_BASE+'ort.wasm.min.mjs');
  ort.env.wasm.wasmPaths=ORT_BASE; ort.env.wasm.numThreads=1; ort.env.logLevel='error';
  const get=async(p,t)=>{const r=await fetch(here(p));if(!r.ok)throw new Error(p+' HTTP '+r.status);return t==='b'?r.arrayBuffer():r.json()};
  const [meta,lab,buf]=await Promise.all([get('models/sign/model-meta.json'),get('models/sign/labels.json'),get('models/sign/model.onnx','b')]);
  const session=await ort.InferenceSession.create(new Uint8Array(buf),{executionProviders:['wasm'],graphOptimizationLevel:'all',logSeverityLevel:3});
  const infer=async inp=>{
    const r=await session.run({frames:new ort.Tensor('float32',inp.data,[1,inp.frames,inp.dim])});
    return {logits:r.logits.data.slice(),embedding:r.embedding.data.slice()};
  };
  return {meta,labels:lab.signs,infer,makeRecognizer:emit=>new Recognizer(meta,lab.signs,infer,emit)};
}

const pts=l=>(l||[]).map(p=>({x:p.x,y:p.y,z:p.z}));
export async function createHolistic(){
  const {FilesetResolver,HolisticLandmarker}=await import(MP_BASE+'vision_bundle.mjs');
  const fs=await FilesetResolver.forVisionTasks(MP_BASE+'wasm');
  let model=null,delegate='GPU';
  const build=async d=>{model=await HolisticLandmarker.createFromOptions(fs,{baseOptions:{modelAssetPath:HOLISTIC,delegate:d},runningMode:'VIDEO'});delegate=d};
  try{await build('GPU')}catch(e){console.warn('GPU',e);await build('CPU')}
  const run=(img,t)=>{
    const r=model.detectForVideo(img,t),hands=[];
    const l=r.leftHandLandmarks[0],rt=r.rightHandLandmarks[0];
    if(l)hands.push({points:pts(l),side:'left'});
    if(rt)hands.push({points:pts(rt),side:'right'});
    const pose=r.poseLandmarks[0],face=r.faceLandmarks[0];
    return {frame:assembleFrame({hands,pose:pose?pts(pose):null,face:face?pts(face):null}),poses:r.poseLandmarks.length,hands:hands.length,draw:{hands:hands.map(h=>h.points),pose:pose?pts(pose):null}};
  };
  return {
    get delegate(){return delegate},
    async detect(img,t){
      try{return run(img,t)}
      catch(e){
        if(delegate!=='GPU')throw e;
        try{model.close()}catch(_){}
        await build('CPU');return run(img,t+1);
      }
    }
  };
}
export {LM};
