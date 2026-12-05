const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '../performance.js'), 'utf8').replace('export ', '');
const createPerformanceController = new Function(source + ';return createPerformanceController')();
const conservative=createPerformanceController(()=>{},0);
assert.equal(conservative.profile.pixelRatio,1);assert.equal(conservative.profile.detectorSize,320);
const changes = [];
const controller = createPerformanceController(profile => changes.push(profile));
let time = 0;
function run(seconds, fps, cost = 5, detector = 20, updateEvery = 1) {
  const finish = time + seconds * 1000;
  let frame = 0;
  while (time < finish) {
    if (frame++ % updateEvery === 0) controller.recordFaceUpdate();
    controller.observe(time, cost, detector);
    time += 1000 / fps;
  }
}
run(3.5, 20); assert.equal(changes.length, 0, 'one slow window must not change quality');
run(3.5, 20); assert.equal(controller.profile.width, 540);
assert.equal(controller.profile.detectionFps, 30, 'lower quality must preserve tracking cadence');
run(7, 30); assert.equal(controller.profile.width, 540, 'recovery must be gradual');
run(20, 30); assert.equal(controller.profile.pixelRatio, 1.5);
const copy = controller.profile; copy.width = 1; assert.equal(controller.profile.width, 720);
controller.reset(); run(7, 30, 3, 100); assert.equal(controller.profile.pixelRatio, 1.25, 'detector pressure also lowers quality');
controller.reset(); const before = changes.length;
time += 60000; controller.observe(time, 1, 20); assert.equal(changes.length, before, 'pause is not a slow frame');
controller.reset();
run(15, 30, 4, 36, 2);
assert.equal(controller.profile.pixelRatio, 1, '15 face updates per second must lower quality even at 30 rendered FPS');
console.log('PASS sustained overload, gradual recovery, profile isolation, detector pressure, pause reset');
