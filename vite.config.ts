import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    include: ['three'],
    exclude: ['three/webgpu'],
  },
});
