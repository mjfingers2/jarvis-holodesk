/**
 * 웹캠을 켜고 끈다. 밖에서 쓰는 것: startCamera, stopCamera, grabFrame 세 개.
 */

export interface Camera {
  readonly video: HTMLVideoElement;
  readonly width: number;
  readonly height: number;
}

let stream: MediaStream | null = null;

/** 웹캠을 켠다. 사용자가 거절하면 throw. */
export async function startCamera(video: HTMLVideoElement): Promise<Camera> {
  stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
  await new Promise<void>((done) => {
    if (video.videoWidth > 0) return done();
    video.addEventListener('loadedmetadata', () => done(), { once: true });
  });
  return { video, width: video.videoWidth, height: video.videoHeight };
}

/** 웹캠을 끈다. */
export function stopCamera(video: HTMLVideoElement): void {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
}

/**
 * 지금 화면 한 장을 픽셀로 가져온다.
 * 화면에 보이는 것과 같도록 좌우를 뒤집어서 준다 — 그래야 스캔한 사진과 3D 가
 * 사용자가 눈으로 본 방향과 같아진다.
 */
export function grabFrame(camera: Camera, scale = 0.5): ImageData {
  const width = Math.max(1, Math.round(camera.width * scale));
  const height = Math.max(1, Math.round(camera.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('캔버스를 못 만들었어요');
  ctx.translate(width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(camera.video, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}
