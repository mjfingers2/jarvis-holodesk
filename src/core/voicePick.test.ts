import { describe, expect, it } from 'vitest';
import { pickJarvisVoice } from './voicePick';

describe('pickJarvisVoice', () => {
  it('구식 기계음(Reed, Eddy) 대신 자연스러운 음성을 우선 고른다', () => {
    const voices = [
      { name: 'Reed (한국어(한국))', lang: 'ko-KR' },
      { name: 'Eddy (한국어(한국))', lang: 'ko_KR' },
      { name: 'Google 한국의', lang: 'ko-KR' },
    ];
    expect(pickJarvisVoice(voices)?.name).toContain('Google');
  });

  it('신경망 한국어 남성 음성(InJoon / Hyunsu)이 있으면 1순위로 고른다', () => {
    const voices = [
      { name: 'Google 한국의', lang: 'ko-KR' },
      { name: 'Microsoft InJoon Online (Natural)', lang: 'ko-KR' },
      { name: 'Yuna', lang: 'ko-KR' },
    ];
    expect(pickJarvisVoice(voices)?.name).toContain('InJoon');
  });

  it('한국어 음성이 하나도 없으면 null', () => {
    expect(pickJarvisVoice([{ name: 'Daniel', lang: 'en-GB' }])).toBeNull();
  });
});
