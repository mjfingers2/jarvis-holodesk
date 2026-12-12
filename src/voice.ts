/**
 * 한국어로 듣고(음성 인식), 자연스러운 한국어 남성 성우 목소리로 대답한다.
 * - 인위적인 딜레이나 억지 피치 변조를 걸지 않고 96kbps 순정 신경망 음성을 그대로 재생한다.
 * - 자주 쓰는 대사는 깨어날 때 미리 받아 두어 지연 없이 바로 말하게 한다.
 * 밖에서 쓰는 것: createVoice 하나.
 */

import { pickJarvisVoice } from './core/voicePick';

export interface Voice {
  readonly supported: boolean;
  /** 듣기 시작. 한 마디 알아들을 때마다 onText 를 부른다. */
  listen(onText: (said: string) => void): void;
  stop(): void;
  say(text: string): void;
  /** 지금 자비스가 말하는 중인가 (제 목소리를 박수로 오해하지 않으려고 본다) */
  speaking(): boolean;
  /** 사용자 클릭 직후 오디오를 깨우고 자주 쓰는 대사를 미리 받아 둔다 */
  warmup?(lines?: readonly string[]): void;
}

interface SpeechResultLike {
  readonly results: ArrayLike<ArrayLike<{ transcript: string }>>;
  readonly resultIndex: number;
}

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechResultLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
}

type RecognitionCtor = new () => RecognitionLike;

function getRecognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function createVoice(): Voice {
  const Ctor = getRecognitionCtor();
  let recognition: RecognitionLike | null = null;
  let wantListening = false;

  let ctx: AudioContext | null = null;
  let activeSource: AudioBufferSourceNode | null = null;
  let speakTicket = 0;
  const clipCache = new Map<string, AudioBuffer>();
  const inflight = new Map<string, Promise<AudioBuffer>>();

  if (typeof window !== 'undefined') {
    if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
    // 부팅 화면이 뜨자마자 서버의 Supertonic-TTS-2 성우 모델을 미리 깨워 둔다
    void fetch('/api/tts?warmup=1').catch(() => undefined);
  }

  function ensureContext(): AudioContext | null {
    if (ctx) return ctx;
    try {
      ctx = new AudioContext();
      return ctx;
    } catch {
      return null;
    }
  }

  function stopCurrentSpeech(): void {
    speakTicket++;
    if (activeSource) {
      try {
        activeSource.stop();
        activeSource.disconnect();
      } catch {
        /* 이미 멈췄으면 무시 */
      }
      activeSource = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  function speakFallback(text: string): void {
    if (!('speechSynthesis' in window)) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ko-KR';
    const picked = pickJarvisVoice(window.speechSynthesis.getVoices());
    if (picked) utterance.voice = picked;
    utterance.rate = 1.0;
    utterance.pitch = 0.96;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  async function loadClip(audioCtx: AudioContext, text: string): Promise<AudioBuffer> {
    const cached = clipCache.get(text);
    if (cached) return cached;

    const pending = inflight.get(text);
    if (pending) return pending;

    const task = (async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 25000);
      try {
        const res = await fetch(`/api/tts?text=${encodeURIComponent(text)}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`TTS ${res.status}`);
        const bytes = await res.arrayBuffer();
        if (bytes.byteLength < 128) throw new Error('empty audio');
        const decoded = await audioCtx.decodeAudioData(bytes.slice(0));
        if (clipCache.size >= 64) {
          const first = clipCache.keys().next().value;
          if (first !== undefined) clipCache.delete(first);
        }
        clipCache.set(text, decoded);
        return decoded;
      } finally {
        window.clearTimeout(timeout);
        inflight.delete(text);
      }
    })();

    inflight.set(text, task);
    return task;
  }

  async function speakNeural(text: string, ticket: number): Promise<void> {
    const audioCtx = ensureContext();
    if (!audioCtx) {
      speakFallback(text);
      return;
    }
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => undefined);
    }

    const buffer = await loadClip(audioCtx, text);
    if (ticket !== speakTicket) return;

    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(audioCtx.destination);
    activeSource = source;
    source.onended = () => {
      if (activeSource === source) activeSource = null;
    };
    source.start();
  }

  return {
    supported: Ctor !== null,

    warmup(lines = []) {
      const audioCtx = ensureContext();
      if (!audioCtx) return;
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => undefined);
      }
      for (const line of lines) {
        const clean = line.trim();
        if (clean) void loadClip(audioCtx, clean).catch(() => undefined);
      }
    },

    listen(onText) {
      if (!Ctor) return;
      wantListening = true;
      recognition = new Ctor();
      recognition.lang = 'ko-KR';
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const said = event.results[i]?.[0]?.transcript ?? '';
          if (said.trim() !== '') onText(said);
        }
      };
      recognition.onerror = (event) => {
        if (event.error === 'not-allowed') wantListening = false;
      };
      recognition.onend = () => {
        if (wantListening) {
          try {
            recognition?.start();
          } catch {
            /* 이미 돌고 있으면 무시 */
          }
        }
      };
      recognition.start();
    },

    stop() {
      wantListening = false;
      recognition?.stop();
      recognition = null;
      stopCurrentSpeech();
    },

    speaking() {
      if (activeSource !== null) return true;
      return 'speechSynthesis' in window && window.speechSynthesis.speaking;
    },

    say(text) {
      const clean = text.trim();
      if (clean === '') return;
      stopCurrentSpeech();
      const ticket = speakTicket;
      void speakNeural(clean, ticket).catch(() => {
        if (ticket === speakTicket) speakFallback(clean);
      });
    },
  };
}
