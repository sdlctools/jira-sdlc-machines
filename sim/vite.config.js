import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The page imports the engine's evaluator (../engine/evaluator.mjs) so the browser and the agreement test run the
// same code: the parent folder is allowed. No external service: everything is served from here.
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 8890, strictPort: true, fs: { allow: ['..'] } },
});
