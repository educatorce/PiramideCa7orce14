// Request the microphone without voice-call processing. Keep rate/channel
// preferences optional so devices can retain their native capture format.
export function openMicrophone(mediaDevices = navigator.mediaDevices) {
  const audio = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 }
  };
  if (mediaDevices.getSupportedConstraints?.().voiceIsolation) audio.voiceIsolation = false;
  return mediaDevices.getUserMedia({ audio, video: false });
}
