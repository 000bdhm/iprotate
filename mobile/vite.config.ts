import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// `--mode ios` builds the same app as a plain (non-module) script for the WKWebView host,
// which loads the bundle from inside the app instead of from a web server.
export default defineConfig(({ mode }) => {
  const ios = mode === 'ios';
  // The IIFE bundle is a plain script, so drop `type="module"` from the HTML tag.
  const classicScript = {
    name: 'ios-classic-script',
    transformIndexHtml: {
      order: 'post' as const,
      handler: (html: string) => html.replace(/ type="module" crossorigin/g, ' defer'),
    },
  };
  return {
    plugins: ios ? [react(), classicScript] : [react()],
    base: './',
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    build: {
      outDir: ios ? 'dist-ios' : 'dist',
      target: 'es2020',
      chunkSizeWarningLimit: 900,
      rollupOptions: ios ? { output: { format: 'iife' as const } } : undefined,
    },
  };
});
