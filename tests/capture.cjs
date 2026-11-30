const fs = require('node:fs'), assert=require('node:assert/strict');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const events=new Map(), elements=new Map(), tracks=[];
class Element {
 constructor(){this.hidden=false;this.disabled=false;this.textContent='';this.readyState=4;this.videoWidth=720;this.videoHeight=1280;this.listeners={};this.attrs={};this.style={setProperty(){},removeProperty(){}};this.classList={contains(){return false},add(){},remove(){}}}
 setAttribute(k,v){this.attrs[k]=v} removeAttribute(k){delete this.attrs[k]}
 addEventListener(k,v){this.listeners[k]=v} setPointerCapture(){} focus(){} play(){return Promise.resolve()} pause(){} load(){}
}
class Track {
 constructor(){this.readyState='live';tracks.push(this)}
 stop(){this.readyState='ended'} clone(){return new Track()}
}
class Stream {
 constructor(audio=false){this.t=audio?[new Track()]:[]}
 getAudioTracks(){return this.t}getTracks(){return this.t}addTrack(t){this.t.push(t)}
}
global.window={addEventListener(k,v){events.set(k,v)}};
global.document={hidden:false,getElementById(id){if(!elements.has(id))elements.set(id,new Element);return elements.get(id)},addEventListener(k,v){events.set(k,v)},createElement(tag){return Object.assign(new Element,{getContext(){return {save(){},restore(){},drawImage(){},translate(){},scale(){}}},captureStream(){recordedSize=[this.width,this.height];return new Stream()},toBlob(cb){cb(new Blob(['photo'],{type:'image/png'}))}})}};
global.HTMLCanvasElement=class{};HTMLCanvasElement.prototype.captureStream=()=>{};
let requests=0, deny=false, pendingResolve=null, pending=false;
Object.defineProperty(global,'navigator',{value:{canShare:()=>false,mediaDevices:{async getUserMedia(options){assert.equal(options.audio.echoCancellation,false);assert.equal(options.audio.noiseSuppression,false);assert.equal(options.audio.autoGainControl,false);requests++; if(deny)throw Error('Denied');if(pending)return new Promise(r=>pendingResolve=r);return new Stream(true)}}}});
let recorded, recordedSize, recordingProfile = { width: 720, height: 1280, fps: 30 };
global.MediaRecorder=class{
 static isTypeSupported(type){return !type.startsWith('video/mp4;')} 
 constructor(stream,options){recorded=stream;this.mimeType=options.mimeType;this.state='inactive';assert.equal(options.audioBitsPerSecond,128000);assert.match(this.mimeType,/opus/)}
 start(){this.state='recording'}
 stop(){this.state='inactive';this.ondataavailable({data:new Blob(['clip'],{type:this.mimeType})});this.onstop()}
};
const src=fs.readFileSync(require('node:path').join(__dirname,'../capture.js'),'utf8').replace(/^import .*$/gm,'').replace('export ','');
const micSource=fs.readFileSync(require('node:path').join(__dirname,'../microphone.js'),'utf8').replace('export ','');
const openMicrophone=new Function(micSource+';return openMicrophone')();
const setup=new Function('cover','openMicrophone',src+';return setupCapture')(()=>({x:0,y:0,width:720,height:1280}),openMicrophone);
let notices=[];const afterRender=setup({getRecordingProfile:()=>recordingProfile,camera:new Element,overlay:new Element,render(){},setReview(){},notify:m=>notices.push(m)});
const el=id=>document.getElementById(id);
(async()=>{
 const down=()=>el('shutter').listeners.pointerdown({button:0,pointerId:1});
 const up=()=>el('shutter').listeners.pointerup({pointerId:1});
 deny=true;down();await sleep(350);up();assert.match(notices.pop(),/micrófono/);assert.equal(recorded,undefined);
 deny=false;down();await sleep(350);assert.equal(recorded.getAudioTracks().length,1);assert.equal(recorded.getAudioTracks()[0],tracks.at(-1),'use the live microphone track directly');up();assert.equal(el('clip').muted,false);assert.equal(el('clip').volume,1);
 assert.ok(tracks.every(t=>t.readyState==='ended'));
 await el('again').onclick();recordingProfile={width:540,height:960,fps:30};down();await sleep(350);assert.deepEqual(recordedSize,[540,960]);recordingProfile={width:720,height:1280,fps:30};afterRender(performance.now());assert.deepEqual(recordedSize,[540,960]);assert.equal(recorded.getAudioTracks().length,1);up();
 await el('again').onclick();const before=requests;down();up();await sleep(0);assert.equal(requests,before);
 await el('again').onclick();pending=true;down();await sleep(350);up();
 const stream=new Stream(true);pendingResolve(stream);await sleep(0);assert.ok(stream.getTracks().every(t=>t.readyState==='ended'));
 pending=false;down();await sleep(350);assert.equal(recorded.getAudioTracks().length,1);up();
 await el('again').onclick();pending=true;down();await sleep(350);document.hidden=true;events.get('visibilitychange')();
 const hiddenStream=new Stream(true);pendingResolve(hiddenStream);await sleep(0);assert.ok(hiddenStream.getTracks().every(t=>t.readyState==='ended'));
 el('clip').play=()=>Promise.reject(Object.assign(Error('autoplay blocked'),{name:'NotAllowedError'}));document.hidden=false;pending=false;await el('again').onclick();down();await sleep(350);up();await sleep(0);assert.match(notices.at(-1),/reproducirlo con sonido/);
 console.log('PASS explicit audio codec, direct mic track, unmuted preview, autoplay notice, automatic mic, repeated recordings, denied permission, photo without mic, cleanup, cancellation and hidden page');
})().catch(e=>{console.error(e);process.exitCode=1});
