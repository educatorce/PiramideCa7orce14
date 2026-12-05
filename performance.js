// Adapt to measured work, independently of device names or touch support.
// Reduce pixel workload before reducing the rate at which we follow the face.
const PROFILES = [
  { pixelRatio: 1, detectorSize: 320, detectionFps: 30, width: 540, height: 960, fps: 30 },
  { pixelRatio: 1.25, detectorSize: 400, detectionFps: 30, width: 720, height: 1280, fps: 30 },
  { pixelRatio: 1.5, detectorSize: 480, detectionFps: 30, width: 720, height: 1280, fps: 30 }
];

export function createPerformanceController(onChange = () => {}, initialLevel = 1) {
  let level = initialLevel, start = null, frames = 0, work = 0, detection = 0;
  let faceUpdates = 0;
  let slow = 0, fast = 0;
  function reset() {
    start = null; frames = work = detection = faceUpdates = 0;
    slow = fast = 0;
  }
  return {
    get profile() { return { ...PROFILES[level] }; },
    reset,
    recordFaceUpdate() { if (start !== null) faceUpdates++; },
    observe(now, renderCost, detectorCost) {
      if (start === null) { start = now; return; }
      frames++; work += renderCost; detection += detectorCost;
      const elapsed = now - start;
      if (elapsed < 3000) return;
      const fps = frames * 1000 / elapsed;
      const trackingFps = faceUpdates * 1000 / elapsed;
      const averageWork = work / frames, averageDetection = detection / frames;
      const overloaded = fps < 26 || (faceUpdates > 0 && trackingFps < 24) || averageWork > 24 || averageDetection > 70;
      const comfortable = fps >= 28 && trackingFps >= 27 && averageWork < 18 && averageDetection < 45;
      slow = overloaded ? slow + 1 : 0;
      fast = comfortable ? fast + 1 : 0;
      const next = slow >= 2 ? Math.max(0, level - 1)
        : fast >= 4 ? Math.min(PROFILES.length - 1, level + 1) : level;
      start = now; frames = work = detection = faceUpdates = 0;
      if (next !== level) {
        level = next; slow = fast = 0;
        onChange({ ...PROFILES[level] });
      }
    }
  };
}
