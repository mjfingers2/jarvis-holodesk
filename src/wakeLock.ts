/**
 * 휴대폰 화면이 저절로 꺼지지 않게 붙잡아 둔다.
 * 화면이 꺼지면 브라우저가 마이크를 놓아 버려서 듣기가 멈추기 때문이다.
 * 밖에서 쓰는 것: keepScreenAwake 하나.
 */

interface SentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', handler: () => void): void;
}

interface WakeLockLike {
  request(type: 'screen'): Promise<SentinelLike>;
}

function api(): WakeLockLike | null {
  const nav = navigator as unknown as { wakeLock?: WakeLockLike };
  return nav.wakeLock ?? null;
}

/**
 * 화면을 깨어 있게 잡는다. 다른 앱에 갔다 오면 저절로 풀리므로 돌아올 때 다시 잡는다.
 * @returns 놓아주는 함수. 이 브라우저가 못 하면 null.
 */
export function keepScreenAwake(): (() => void) | null {
  const wakeLock = api();
  if (!wakeLock) return null;

  let sentinel: SentinelLike | null = null;
  let wanted = true;

  const grab = (): void => {
    if (!wanted || sentinel || document.visibilityState !== 'visible') return;
    void wakeLock
      .request('screen')
      .then((got) => {
        if (!wanted) {
          void got.release();
          return;
        }
        sentinel = got;
        got.addEventListener('release', () => {
          sentinel = null;
        });
      })
      .catch(() => {
        /* 배터리 절약 모드 등에서는 거절당한다 */
      });
  };

  const onVisible = (): void => {
    if (document.visibilityState === 'visible') grab();
  };

  grab();
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    wanted = false;
    document.removeEventListener('visibilitychange', onVisible);
    void sentinel?.release();
    sentinel = null;
  };
}
