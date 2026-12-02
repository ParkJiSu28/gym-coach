/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * 보안 정책(CSP): 배포본에만 적용 (개발 서버의 HMR 은 inline/웹소켓이 필요)
 * - 스크립트는 이 사이트 파일만 실행 → 외부 스크립트 주입 차단
 * - 네트워크는 이 사이트와 api.anthropic.com 만 → 키가 다른 서버로 새어 나갈 경로 차단
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.anthropic.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const cspPlugin: Plugin = {
  name: 'csp-meta',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`);
  },
};

export default defineConfig({
  // 상대 경로: GitHub Pages 처럼 하위 경로(/저장소이름/)에 배포해도 동작 (화면 이동은 # 해시 방식)
  base: './',
  plugins: [
    cspPlugin,
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: '근비대 코치 — 헬스 보조',
        short_name: '근비대 코치',
        description: '운동 기록 · 부위별 피로도 · 근거 기반 다음 세션 계획',
        lang: 'ko',
        theme_color: '#0b0b0d',
        background_color: '#0b0b0d',
        display: 'standalone',
        orientation: 'portrait',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['fake-indexeddb/auto'],
    coverage: {
      include: ['src/engine/**', 'src/data/db.ts', 'src/data/transfer.ts'],
      thresholds: { lines: 80, functions: 80, branches: 75 },
    },
  },
});
