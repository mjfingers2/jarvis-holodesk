import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
// @ts-expect-error -- 공용 Node ESM 음성 핸들러
import ttsHandler from './api/tts.mjs';
// @ts-expect-error -- 공용 Node ESM 3D 복원 핸들러
import recon3dHandler from './api/recon3d.mjs';

function jarvisApiPlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (req.url?.startsWith('/api/tts')) {
      void ttsHandler(req, res);
      return;
    }
    if (req.url?.startsWith('/api/recon3d')) {
      void recon3dHandler(req, res);
      return;
    }
    next();
  };
  return {
    name: 'jarvis-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [jarvisApiPlugin()],
  server: { port: 5261 },
  preview: { port: 5261 },
  build: {
    rollupOptions: {
      input: {
        site: resolve(import.meta.dirname, 'index.html'),
        app: resolve(import.meta.dirname, 'app/index.html'),
      },
    },
  },
});
