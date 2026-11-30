const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=fs.readFileSync(path.join(__dirname,'../microphone.js'),'utf8').replace('export ','');
const openMicrophone=new Function(source+';return openMicrophone')();
(async()=>{
 for(const supportsIsolation of [false,true]){
  let requested;
  const stream={};const devices={getSupportedConstraints:()=>({voiceIsolation:supportsIsolation}),getUserMedia:async constraints=>{requested=constraints;return stream}};
  assert.equal(await openMicrophone(devices),stream);
  assert.equal(requested.video,false);
  for(const key of ['echoCancellation','noiseSuppression','autoGainControl'])assert.equal(requested.audio[key],false);
  assert.deepEqual(requested.audio.channelCount,{ideal:1});assert.deepEqual(requested.audio.sampleRate,{ideal:48000});
  assert.equal(Object.hasOwn(requested.audio,'voiceIsolation'),supportsIsolation);
  if(supportsIsolation)assert.equal(requested.audio.voiceIsolation,false);
 }
 const denied=Object.assign(Error('denied'),{name:'NotAllowedError'});let calls=0;
 await assert.rejects(openMicrophone({getUserMedia:async()=>{calls++;throw denied}}),error=>error===denied);
 assert.equal(calls,1,'do not silently fall back to processed audio or repeat a permission denial');
 console.log('PASS unprocessed microphone, optional rate/channel preferences, voice isolation support, original errors preserved');
})().catch(error=>{console.error(error);process.exitCode=1});
