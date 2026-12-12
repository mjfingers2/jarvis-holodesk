import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mjfingers2.jarvisholodesk',
  appName: 'JARVIS',
  webDir: 'dist',
  ios: {
    // 홀로그램이 화면을 꽉 채우도록 배경을 어둡게 두고, 영상이 전체화면으로 튀지 않게 한다.
    backgroundColor: '#04070c',
    contentInset: 'always',
  },
};

export default config;
