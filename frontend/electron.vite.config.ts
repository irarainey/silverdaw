import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    build: {
      // Bundle metadata and its pure-JS tree; the production collector has
      // previously omitted transitives even with hoisted pnpm linking.
      externalizeDeps: { exclude: ['music-metadata'] },
      rolldownOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          fileTagWorker: resolve(__dirname, 'src/main/fileTagWorker.ts')
        }
      },
      outDir: 'out/main'
    }
  },
  preload: {
    build: {
      outDir: 'out/preload',
      // Force CommonJS output for the preload bundle. The renderer runs with
      // `sandbox: true` (see frontend/src/main/index.ts), and Electron only
      // accepts CJS preload scripts in sandboxed renderers — an ESM preload
      // is silently rejected, which leaves `window.silverdaw` undefined and
      // every menu-driven IPC call (Import, Toggle DevTools, …) no-ops.
      rolldownOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs'
        }
      }
    }
  },
  renderer: {
    root: 'src/renderer',
    // Serve the icons folder as a Vite public dir so `index.html` can
    // load the logo before any Vue / Tailwind code has evaluated — the
    // static splash inside `<div id="app">` needs the image at a
    // fetchable URL from the very first paint, and the standard
    // `@resources` alias only works for code that goes through the
    // module graph.
    publicDir: resolve(__dirname, 'resources/icons'),
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared'),
        // Icons + future static assets live at the project root (outside
        // `src/renderer/`) so the main process can also reach them via
        // `app.getAppPath()`. Renderer code imports them through this
        // alias and Vite handles the asset URL generation.
        '@resources': resolve(__dirname, 'resources')
      }
    },
    plugins: [vue(), tailwindcss()],
    build: {
      outDir: 'out/renderer',
      rolldownOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html')
        }
      }
    }
  }
})
