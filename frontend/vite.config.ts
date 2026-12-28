import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The Zama SDK resolves its WASM relative to its own files; pre-bundling would break that.
  optimizeDeps: { exclude: ['@fhevm/sdk'] },
  build: { target: 'esnext', chunkSizeWarningLimit: 12000 },
  worker: { format: 'es' },
});
