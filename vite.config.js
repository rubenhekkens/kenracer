import { defineConfig } from 'vite';
// relative base so the built game also works from a sub-path such as https://<user>.github.io/kenracer/
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 1200 } });
