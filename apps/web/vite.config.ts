import { defineConfig } from 'vite';

export default defineConfig({
  // The production site uses sports.eo2mate.com.
  base: '/',
  esbuild: { jsx: 'automatic' },
});
