const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const makeController = new Function(read('performance.js').replace('export ', '') + ';return createPerformanceController')();
const source = read('app.js').replace(/^import .*;\n/gm, '');
const flush = async () => { for(let i=0;i<12;i++) await Promise.resolve(); };
function harness(withVideoCallbacks, mobile = false, slowInit = false) {
  const elements = new Map(), events = {}, raf = new Map(), vfc = new Map(), timers = new Map(), streams = [], requests = [];
  let serial = 0, now = 0, renders = 0, detections = 0, config, inFlight = 0, maxInFlight = 0, pendingDetection, deferDetection = false, pendingCamera, deferCamera = false, initialized = false, finishInitialization;
  function element(id) {
    if (!elements.has(id)) elements.set(id, { hidden: id !== 'intro', disabled: false, textContent: '', currentTime: 0,
      readyState: 4, videoWidth: 1280, videoHeight: 720, classList: { toggle(){} }, focus(){}, play: async()=>{},
      getContext: ()=>({drawImage(){}}) });
    return elements.get(id);
  }
  const camera = element('camera');
  if(withVideoCallbacks) {
    camera.requestVideoFrameCallback = cb => {const id=++serial;vfc.set(id,cb);return id};
    camera.cancelVideoFrameCallback = id => vfc.delete(id);
  }
  const doc = {hidden:false,getElementById:element,createElement:()=>element('canvas'),addEventListener:(e,cb)=>events[e]=cb};
  const scene = {reset(){},setQuality(){},track(){},render(){renders++}};
  const detector = class {
    async initialize(){if(slowInit)await new Promise(resolve=>finishInitialization=resolve);initialized=true}
    setOptions(o){assert.equal(o.refineLandmarks,true)} onResults(cb){this.results=cb}
    async send() {assert.ok(initialized,'engine initializes before inference');detections++;inFlight++;maxInFlight=Math.max(inFlight,maxInFlight);if(deferDetection) await new Promise(r=>pendingDetection=r);inFlight--;this.results({multiFaceLandmarks:[]});} close(){}
  };
  const navigator = {mediaDevices:{async getUserMedia(options){
    requests.push(options); if(deferCamera) await new Promise(r=>pendingCamera=r);
    const track={stopped:false,stop(){this.stopped=true},getSettings:()=>({facingMode:'user'})};
    const stream={getTracks:()=>[track],getVideoTracks:()=>[track]};streams.push(stream);return stream;
  }}};
  const api = new Function('createScene','setupCapture','createPerformanceController','document','window','navigator','FaceMesh','performance','requestAnimationFrame','cancelAnimationFrame','setTimeout','clearTimeout','matchMedia',source)(
    async()=>scene,c=>{config=c;return ()=>{}},makeController,doc,{addEventListener:(e,cb)=>events[e]=cb},navigator,detector,{now:()=>now},cb=>{const id=++serial;raf.set(id,cb);return id},id=>raf.delete(id),(cb,delay=0)=>{const id=++serial;timers.set(id,{cb,due:now+delay});return id},id=>timers.delete(id),()=>({matches:mobile}));
  return {element,doc,events,streams,requests,raf,vfc,get renders(){return renders},get detections(){return detections},get maxInFlight(){return maxInFlight},
    finishInitialization:()=>finishInitialization(),
    start:()=>element('start').onclick(), review:v=>config.setReview(v),
    deferDetection:v=>deferDetection=v, finishDetection:()=>pendingDetection(),
    deferCamera:v=>deferCamera=v, finishCamera:()=>pendingCamera(),
    async step(t,video=true,deliverVideoCallbacks=true){now=t;if(video)camera.currentTime=t/1000;if(video && deliverVideoCallbacks){const callbacks=[...vfc.values()];vfc.clear();for(const cb of callbacks)cb(t);}const callbacks=[...raf.values()];raf.clear();for(const cb of callbacks)cb(t);const due=[...timers.entries()].filter(([,v])=>v.due<=now);for(const [id,task] of due){timers.delete(id);task.cb()}await flush();}
  };
}
(async()=>{
 for (const refresh of [60,90,120]) for(const callbacks of [false,true]) {
  const h=harness(callbacks);await h.start();
  assert.equal(h.requests[0].video.frameRate.max,30);
  for(let frame=0;frame<refresh*4;frame++) await h.step(frame*1000/refresh,frame % Math.round(refresh/30)===0);
  assert.ok(h.renders>=118 && h.renders<=122,`${refresh}Hz rendered ${h.renders} frames`);
  assert.ok(h.detections>=118 && h.detections<=121, `${refresh}Hz tracking only updated ${h.detections} times`);
  assert.equal(h.maxInFlight,1);
  await h.review(true);assert.ok(h.streams.every(s=>s.getTracks()[0].stopped));assert.equal(h.raf.size,0);assert.equal(h.vfc.size,0);
  await h.review(false);assert.equal(h.streams.length,2);assert.equal(h.streams[1].getTracks()[0].stopped,false);
  h.doc.hidden=true;h.events.visibilitychange();assert.ok(h.streams[1].getTracks()[0].stopped);assert.equal(h.raf.size,0);
  h.events.pagehide();h.doc.hidden=false;h.events.visibilitychange();await flush();assert.equal(h.streams.length,3,'resume after visibilitychange and pagehide');
 }
 const cold = harness(true,true);
 await cold.start();
 cold.deferDetection(true);
 await cold.step(0);
 for(let i=1;i<=30;i++) await cold.step(i*1000/30);
 cold.deferDetection(false);
 cold.finishDetection();
 await flush();
 for(let i=31;i<=60;i++) await cold.step(i*1000/30);
 assert.equal(cold.detections,31,'one second of startup cost must not throttle subsequent frames');
 const h=harness(true);await h.start();h.deferDetection(true);await h.step(0);await h.step(100);assert.equal(h.maxInFlight,1);assert.equal(h.detections,1);
 await h.review(true);await h.review(false);await h.step(200);assert.equal(h.detections,1,'old detector call cannot overlap a new session');h.deferDetection(false);h.finishDetection();await flush();assert.equal(h.detections,1,'inference completion must yield before starting the next call');await h.step(233,false);assert.equal(h.detections,2,'animation fallback consumes the latest waiting image');await h.step(300);assert.equal(h.detections,3);
 h.doc.hidden=true;h.events.visibilitychange();h.deferCamera(true);h.doc.hidden=false;h.events.visibilitychange();await flush();h.doc.hidden=true;h.events.visibilitychange();h.finishCamera();await flush();assert.ok(h.streams.at(-1).getTracks()[0].stopped,'late camera grant must be released');
 // Model download/initialization is an explicit startup phase, not a blocked first send.
 const loading=harness(true,true,true);const loadingStart=loading.start();await flush();
 assert.equal(loading.element('start-label').textContent,'Cargando filtro…');
 assert.equal(loading.requests.length,0);assert.equal(loading.detections,0);
 loading.finishInitialization();await loadingStart;assert.equal(loading.requests.length,1);
 // rVFC support is insufficient: simulate callbacks disappearing while video keeps advancing.
 const stalled=harness(true,true);await stalled.start();
 assert.equal(stalled.requests[0].video.width.ideal,960);
 assert.equal(stalled.requests[0].video.height.ideal,540);
 assert.equal(stalled.element('start-label').textContent,'Activando cámara…');
 await stalled.step(0);
 for(let i=1;i<=30;i++) await stalled.step(i*1000/30,true,false);
 assert.ok(stalled.detections>=29,'tracking must continue when supported video callbacks stall');
 assert.ok(stalled.renders>=29,'rendering must continue between detections');
 // One unchanged camera frame must not be reprocessed by the two schedulers.
 const count=stalled.detections;
 for(let i=31;i<=40;i++) await stalled.step(i*1000/30,false,false);
 assert.equal(stalled.detections,count);
 console.log('PASS mobile conservative startup, stalled rVFC fallback, inference task yield, no duplicate image, 60/90/120 Hz, video callback and fallback, 30 FPS, 30 Hz tracking, serial detection with browser time between calls, review pause/resume, visibility/pagehide, stale camera grant');
})().catch(error=>{console.error(error);process.exitCode=1});
