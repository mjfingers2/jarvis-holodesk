/**
 * 맥 화면(또는 창 하나)을 한 장 찍어 온다. 화면을 보고 요약해 달라고 할 때 쓴다.
 * 고를 창은 사용자가 직접 고른다 — 몰래 찍지 않는다.
 * 밖에서 쓰는 것: grabScreen 하나.
 */

/** @returns 찍은 화면 PNG(data URL). 사용자가 취소하면 null */
export async function grabScreen(maxWidth = 1280): Promise<string | null> {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    // 첫 프레임이 들어올 때까지 한 번 기다린다
    await new Promise((done) => requestAnimationFrame(done));

    const scale = Math.min(1, maxWidth / Math.max(1, video.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);

    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    return ctx ? canvas.toDataURL('image/png') : null;
  } catch {
    return null;
  }
}
