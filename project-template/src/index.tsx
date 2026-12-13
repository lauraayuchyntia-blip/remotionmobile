import {AbsoluteFill, interpolate, useCurrentFrame} from 'remotion';
// Audio/Video: pakai versi @remotion/media (yang dari 'remotion' tidak didukung web-renderer)
// import {Audio} from '@remotion/media';

const MyVideo = () => {
  const f = useCurrentFrame();
  const x = interpolate(f, [0, 90], [0, 600], {extrapolateRight: 'clamp'});
  return (
    <AbsoluteFill style={{background: '#101828', justifyContent: 'center'}}>
      <div style={{marginLeft: x, width: 120, height: 120, background: 'orange', borderRadius: 24}} />
    </AbsoluteFill>
  );
};

// Wajib: renderer membaca export ini
export const composition = {
  id: 'main',
  component: MyVideo,
  durationInFrames: 150,
  fps: 30,
  width: 1280,
  height: 720,
  calculateMetadata: null,
};
export const inputProps = {};
