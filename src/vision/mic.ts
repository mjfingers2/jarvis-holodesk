/**
 * 마이크로 들어오는 소리의 세기를 잰다 (계기판의 "소리" 바늘).
 * 녹음하지 않고, 지금 순간의 크기만 본다.
 * 밖에서 쓰는 것: createMicMeter 하나.
 */

export interface MicMeter {
  /** 0~100 */
  level(): number;
  close(): void;
}

export async function createMicMeter(): Promise<MicMeter | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const audio = new AudioContext();
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);

    return {
      level() {
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (const sample of buffer) sum += sample * sample;
        const rms = Math.sqrt(sum / buffer.length);
        // 사람이 듣는 느낌에 가깝게 로그로 펴 준다.
        return Math.round(Math.min(100, Math.max(0, (20 * Math.log10(rms + 1e-6) + 70) * 1.4)));
      },
      close() {
        stream.getTracks().forEach((track) => track.stop());
        void audio.close();
      },
    };
  } catch {
    return null;
  }
}
