/**
 * 아이폰·아이패드 앱에서 듣기. 사파리 웹뷰에는 웹 음성 인식이 없어서
 * 애플 기본 음성 인식을 쓰는 플러그인으로 대신 듣는다.
 * 밖에서 쓰는 것: isNativeApp, startNativeListening 두 개.
 */

interface SpeechPlugin {
  requestPermissions(): Promise<{ speechRecognition: string }>;
  available(): Promise<{ available: boolean }>;
  start(options: Record<string, unknown>): Promise<void>;
  stop(): Promise<void>;
  removeAllListeners(): Promise<void>;
  addListener(
    event: string,
    handler: (data: { matches?: string[]; status?: string }) => void,
  ): Promise<unknown>;
}

export function isNativeApp(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return cap?.isNativePlatform?.() === true;
}

/**
 * 계속 듣다가 한 마디 알아들을 때마다 onText 를 부른다.
 * @returns 멈추는 함수. 앱이 아니거나 권한이 없으면 null.
 */
export async function startNativeListening(
  onText: (said: string) => void,
): Promise<(() => void) | null> {
  if (!isNativeApp()) return null;
  try {
    const module = (await import('@capacitor-community/speech-recognition')) as unknown as {
      SpeechRecognition: SpeechPlugin;
    };
    const plugin = module.SpeechRecognition;

    const permission = await plugin.requestPermissions();
    if (permission.speechRecognition !== 'granted') return null;
    const { available } = await plugin.available();
    if (!available) return null;

    let running = true;
    let lastSaid = '';

    await plugin.addListener('partialResults', (data) => {
      const said = data.matches?.[0] ?? '';
      if (said === '' || said === lastSaid) return;
      lastSaid = said;
      onText(said);
    });

    // 애플 인식은 한 번에 1분쯤에서 끊기므로 주기적으로 다시 건다.
    const restart = async (): Promise<void> => {
      if (!running) return;
      try {
        await plugin.stop();
      } catch {
        /* 안 돌고 있었으면 무시 */
      }
      lastSaid = '';
      try {
        await plugin.start({ language: 'ko-KR', partialResults: true, popup: false });
      } catch {
        /* 다음 차례에 다시 해 본다 */
      }
    };

    await restart();
    const timer = window.setInterval(() => void restart(), 45000);

    return () => {
      running = false;
      window.clearInterval(timer);
      void plugin.stop();
      void plugin.removeAllListeners();
    };
  } catch {
    return null;
  }
}
