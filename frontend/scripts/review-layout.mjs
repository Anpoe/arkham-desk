// Build the real connection dialog in memory for the offline Playwright layout check.
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

const input = resolve('scripts/review-probe.tsx').replaceAll('\\', '/')
const bundle = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    react(),
    {
      name: 'synthetic-owner',
      enforce: 'pre',
      resolveId(id) {
        if (id.endsWith('review-probe.tsx')) return input
      },
      load(id) {
        if (id !== input) return
        return `
      import {createRoot} from 'react-dom/client'
      import {MemoryRouter} from 'react-router-dom'
      import i18n from 'i18next'
      import {initReactI18next} from 'react-i18next'
      import en from '../src/locales/en-US.json'
      import zh from '../src/locales/zh-CN.json'
      import Panel from '../src/components/campaigns/ConnectionPanel'
      import EpisodePicker from '../src/components/campaigns/EpisodePicker'
      import History from '../src/components/campaigns/CampaignHistory'
      import '../src/index.css'
      import '../src/components/campaigns/hostPlay.css'
      import '../src/components/campaigns/sessionDesk.css'
      import '../src/components/campaigns/campaignStage.css'
      const data = {actor:'owner',generation:'fixture',campaign_id:'campaign-012456',revision:4,
        memories:[{id:'entry-111111',kind:'fact',session_number:8,text:'Gate',quote:'Gate',source:'external:log',
          names:['Ayla'],known_names:[],affected:[],scene:'scene',scene_name:'Gate'}],
        citations:[{source_status:'changed',target:'other',target_name:'Port',resource_kind:'book',
          name:'Atlas',page:42,purpose:'Port',quote:'A quote'}]}
      i18n.use(initReactI18next).init({lng:document.documentElement.lang,
        resources:{en:{translation:en},zh:{translation:zh}}}).then(()=>{
          createRoot(document.body).render(<MemoryRouter>
            {document.body.dataset.episodes ?
              <EpisodePicker data={{...data, sessions:[{id:'session',number:2,ended:true}],records:[]}}
                name="雾港 / The Harbour" modules={[{id:'m',title:'Clock Tower'}]}
                disabled={false} refresh={async()=>{}} /> :
              <Panel data={data} disabled={false} refresh={async()=>{}} />}
            <History data={data} scene="scene"/>
          </MemoryRouter>)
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
