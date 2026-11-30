const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
// Use the actual scene and pose calculations; only the GPU and eye model are stubbed.
class Vector {
  set(x,y,z){Object.assign(this,{x,y,z});return this}
  setScalar(value){return this.set(value,value,value)}
}
class Object3D {
  constructor(){this.children=[];this.position=new Vector;this.scale=new Vector;this.rotation=new Vector}
  add(...objects){this.children.push(...objects)}
  updateProjectionMatrix(){}
}
const THREE = {Group:Object3D,Scene:Object3D,OrthographicCamera:Object3D,DirectionalLight:Object3D,
  PointLight:Object3D,AmbientLight:Object3D,MathUtils:{clamp:(n,lo,hi)=>Math.min(hi,Math.max(lo,n))}};
let resize, rendered;
const renderer = {
  ratio: 1.25, setPixelRatio(v){this.ratio=v}, getPixelRatio(){return this.ratio},
  setSize(){}, render(scene){rendered=scene}
};
const model = new THREE.Group();
const pyramid = {model, resetEye(){}, updateEye(){}};
const source = fs.readFileSync(path.join(__dirname, '../scene.js'), 'utf8').replace(/^import .*;\n/gm, '').replaceAll('export ', '');
const setup = new Function('THREE','ResizeObserver','devicePixelRatio','pyramidProfile',source+';return setup')(
  THREE,class {constructor(cb){resize=cb}observe(){resize()}},2,
  // Use the real pyramid profile without generating any textures or eye geometries.
  new Function('THREE',fs.readFileSync(path.join(__dirname,'../piramide-antes.js'),'utf8').replaceAll('export ','')+';return pyramidProfile')(THREE)
);
const scene=setup(renderer,pyramid,{clientWidth:360,clientHeight:640},{videoWidth:1280,videoHeight:720});
const points=Array.from({length:478},()=>({x:.5,y:.5,z:0}));
for(const [i,x,y] of [[33,.45,.43],[263,.55,.43],[234,.4,.5],[454,.6,.5],[10,.5,.3],[152,.5,.7]]) points[i]={x,y,z:0};
scene.track(points,false);scene.render(0);
const mask=rendered.children.find(child=>child.children.includes(model));
const initial=mask.position.x;
const shifted=points.map(p=>({...p,x:p.x+.1}));scene.track(shifted,false);scene.render(1000/30);
const firstFrame=mask.position.x;scene.render(1000);
const settled=mask.position.x;
assert.ok(Math.abs(settled-initial)>1,'head movement must move the mask');
const response=(firstFrame-initial)/(settled-initial);
assert.ok(response>.85,`first-frame response was only ${Math.round(response*100)}%`);
scene.setQuality({pixelRatio:1});scene.render(1034);
assert.equal(renderer.ratio,1);assert.equal(mask.visible,true);assert.ok(Math.abs(mask.position.x-settled)<.001,'quality changes must preserve the tracked pose');
console.log('PASS head translation reaches '+Math.round(response*100)+'% of target within one 30 FPS frame; quality resizing preserves pose');
