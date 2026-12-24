import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { english } from './i18n/plugin'

/** أدوات فك صور السكانر من pdfjs، بأسمائها مثل ما تطلبها المكتبة. */
const pdfWasm = {
  name: 'pdf-wasm',
  generateBundle(this: { emitFile(f: { type: 'asset'; fileName: string; source: Uint8Array }): string }) {
    for (const f of ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']) this.emitFile({ type: 'asset', fileName: `pdf/${f}`, source: readFileSync(`node_modules/pdfjs-dist/wasm/${f}`) })
  }
}

export default defineConfig({
  main: {
    plugins: [english('main')],
    build: {
      // voice-engine عملية لحالها، ومكتبتها الأصلية ما تنحزم.
      rollupOptions: { input: { index: 'src/main/index.ts', 'voice-engine': 'src/main/voice-engine.ts' }, external: ['onnxruntime-node'] }
    }
  },
  preload: {},
  renderer: {
    build: { minify: true },
    plugins: [english('renderer'), react(), pdfWasm]
  }
})
