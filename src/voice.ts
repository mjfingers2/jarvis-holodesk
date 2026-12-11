/**
 * 한국어로 듣고(음성 인식), 한국어로 대답한다(읽어 주기).
 * 크롬에서만 듣기가 되고, 안 되는 브라우저에서는 타자로 명령을 받는다.
 * 밖에서 쓰는 것: createVoice 하나.
 */

export interface Voice {
  readonly supported: boolean;
  /** 듣기 시작. 한 마디 알아들을 때마다 onText 를 부른다. */
  listen(onText: (said: string) => void): void;
  stop(): void;
  say(text: string): void;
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

  return {
    supported: Ctor !== null,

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
    },

    say(text) {
      if (text === '' || !('speechSynthesis' in window)) return;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ko-KR';
      utterance.rate = 1.05;
      utterance.pitch = 0.9;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    },
  };
}
