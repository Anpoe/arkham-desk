// Bundle the production table and save queue without starting a web server.
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

const input = resolve('scripts/host-probe.tsx').replaceAll('\\', '/')
const bundle = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    react(),
    {
      name: 'host-probe',
      enforce: 'pre',
      resolveId(id) {
        if (id.endsWith('host-probe.tsx')) return input
      },
      load(id) {
        if (id !== input) return
        return `
          import {createRoot} from 'react-dom/client'
          import {BrowserRouter,Routes,Route} from 'react-router-dom'
          import i18n from 'i18next'
          import {initReactI18next} from 'react-i18next'
          import zh from '../src/locales/zh-CN.json'
          import Play from '../src/views/table/Play'
          import CodexSessions from '../src/components/settings/CodexSessions'
          import TableLayout from '../src/views/table/TableLayout'
          import '../src/index.css'
          i18n.use(initReactI18next).init({lng:'zh',resources:{zh:{translation:zh}}}).then(()=>{
            createRoot(document.body).render(<BrowserRouter><Routes>
              <Route path="/test-connections" element={<CodexSessions />} />
              <Route path="/test-campaign" element={<CodexSessions campaign={{id:'trial',name:'远航'}} />} />
              <Route element={<TableLayout actor="one" />}>
                <Route path="/play" element={<Play />} />
              </Route>
            </Routes></BrowserRouter>)
          })
        `
      },
    },
  ],
  build: {
    write: false,
    lib: { entry: input, formats: ['iife'], name: 'Probe' },
    cssCodeSplit: false,
  },
})
const files = bundle[0]?.output ?? bundle.output
process.stdout.write(
  JSON.stringify({
    js: files.find((f) => f.type === 'chunk').code,
    css: files.find((f) => f.fileName.endsWith('.css')).source,
  })
)
