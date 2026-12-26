import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: [
        { find: '@renderer', replacement: resolve(__dirname, 'src/renderer/src') },
        { find: '@store', replacement: resolve(__dirname, 'src/store') },
        { find: '@types', replacement: resolve(__dirname, 'src/types') },
        {
          find: '@lowlight-common',
          replacement: resolve(__dirname, 'node_modules/lowlight/lib/common.js')
        },
        {
          find: '@lowlight-core',
          replacement: resolve(__dirname, 'node_modules/lowlight/lib/index.js')
        },
        {
          find: /^lowlight$/,
          replacement: resolve(__dirname, 'src/renderer/src/utils/lowlightSlim.js')
        }
      ]
    },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html')
        },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
              return 'vendor-react'
            }
            if (id.includes('node_modules/katex/')) {
              return 'vendor-katex'
            }
            if (
              id.includes('node_modules/react-markdown/') ||
              id.includes('node_modules/remark-') ||
              id.includes('node_modules/rehype-') ||
              id.includes('node_modules/lowlight/') ||
              id.includes('node_modules/highlight.js/')
            ) {
              return 'vendor-markdown'
            }
            if (id.includes('node_modules/dexie/') || id.includes('node_modules/zustand/')) {
              return 'vendor-data'
            }
            return undefined
          }
        }
      }
    }
  }
})
