/**
 * 마이크로 들어오는 소리의 세기를 잰다 (계기판 바늘 + 박수 감지).
 * 브라우저 기본 노이즈 캔슬링이 켜져 있으면 짧은 박수 소리를 잡음으로 보고 죽여 버리므로,
 * 음성 가공(echoCancellation·noiseSuppression·autoGainControl)을 끄고 생 파형을 읽는다.
 * 밖에서 쓰는 것: createMicMeter 하나.
 */

export interface MicMeter {
  /** 0~100 */
  level(): number;
  close(): void;
}

export async function createMicMeter(): Promise<MicMeter | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });
    const audio = new AudioContext();
    if (audio.state === 'suspended') {
      void audio.resume().catch(() => undefined);
    }
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    // 48kHz 기준 약 21ms 창 — 16ms 간격으로 읽을 때 빈틈 없이 모든 박수 순간을 덮는다.
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.15;
    source.connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);

    return {
      level() {
        if (audio.state === 'suspended') {
          void audio.resume().catch(() => undefined);
        }
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        let peak = 0;
        for (const sample of buffer) {
          const abs = Math.abs(sample);
          if (abs > peak) peak = abs;
          sum += sample * sample;
        }
        const rms = Math.sqrt(sum / buffer.length);
        // 박수처럼 몇 ms 만 튀는 충격음은 평균(rms)만 내면 작아지므로 순간 최대치(peak)를 함께 반영한다.
        const energy = Math.max(rms, peak * 0.52);
        return Math.round(Math.min(100, Math.max(0, (20 * Math.log10(energy + 1e-6) + 70) * 1.4)));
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
