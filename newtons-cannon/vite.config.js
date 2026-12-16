import { defineConfig } from 'vite';

export default defineConfig({
  // Base path — set to './' for relative paths (GitHub Pages compatible)
  base: './',
  
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0, // Don't inline any assets (keep heightmap as file)
    target: 'es2020',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three';
          }
        },
      },
    },
  },

  // Web Worker configuration
  worker: {
    format: 'es',
  },

  server: {
    open: true,
  },
});
