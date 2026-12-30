import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const proxy = {
  '/api': { target: process.env.API_URL ?? 'http://api:4000', ws: true, xfwd: !process.env.TRUST_ADDRESS },
};

/** Only this app's own files may run or be asked for. Other websites and text inside a message may not. */
const rules = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const contentRules: Plugin = {
  name: 'content-rules',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: rules }, injectTo: 'head-prepend' },
  ],
};

export default defineConfig({
  plugins: [react(), contentRules],
  server: { host: true, port: 5273, strictPort: true, proxy },
  preview: { host: true, port: 5273, strictPort: true, proxy },
  // It finds its .wasm file next to itself.
  optimizeDeps: { exclude: ['@matrix-org/matrix-sdk-crypto-wasm'] },
  build: { target: 'es2023', chunkSizeWarningLimit: 900 },
});
