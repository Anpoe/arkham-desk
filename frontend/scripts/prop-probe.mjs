// Isolated bundle for prop-probe.py. No server or real library required.
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
const entry = resolve('scripts/prop-probe.tsx').replaceAll('\\', '/')
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    react(),
    {
      name: 'prop-probe',
      enforce: 'pre',
      resolveId(id) {
        if (id.endsWith('prop-probe.tsx')) return entry
      },
      load(id) {
        if (id === entry)
          return `
    import React,{useState} from 'react'
    import {createRoot} from 'react-dom/client'
    import '../src/index.css'
    import '../src/views/table/play.css'
    import '../src/views/table/prep.css'
    import PropArt from '../src/views/table/PropArt'
    import TeamCard from '../src/views/table/TeamCard'
    import PropEffect from '../src/views/table/PropEffect'
    import PropCard from '../src/views/table/PropCard'
    import i18n from 'i18next'
    import {initReactI18next} from 'react-i18next'
    import zh from '../src/locales/zh-CN.json'
    const actor={id:'a',name:'安娜',stats:{HP:10},items:['封蜡','银质怀表']}
    const props=['短链','长链'].map((description,i)=>({owner:'a',name:'银质怀表',description,id:String(i),template:'item-v1'}))
    const args=new URLSearchParams(location.search)
    const panel={schema:1,kind:'html',mode:'dialog',text:'文字版',html:'<article><strong style="color:navy">公开信</strong></article>',script:args.has('timeout')?'while(true){}':'return {value:state.value+1,lines:[[0,0,99,99]],text:"拨动"+state.value}'}
    if(args.has('open'))props[0].panel={schema:1,mode:'panel',kind:'watch_open',text:'内盖刻着两个小字。'}
    if(args.has('html'))panel.mode='full'
    if(args.has('html'))props[0]={...props[0],panel,name:'终端'}
    if(args.has('long'))props[0].name='Old Silver Watch with an extremely long name 长标题'.repeat(2)
    function Demo(){
     const [open,show]=useState(null)
     const [active,enable]=useState(args.has('effect'))
     const [views,save]=useState({})
     if(args.has('prep'))return <main className="pt-root prep" style={{padding:12}}><PropArt module="m" revision="1"/></main>
     return <main className="pt-root pt-game" style={{maxWidth:340,padding:12}}>
     {active && <PropEffect cue={{kind:'light',seconds:45,label:'煤气灯'}} onSkip={()=>enable(false)}/>}
     <TeamCard actor={actor} tracked={args.has('before')?[]:props} onProp={show} onSearch={()=>{}} onEdit={()=>{}}/>
     {open!==null && <PropCard item={props[open]} state={{actors:[actor],known:[]}} module={{entries:[]}}
       view={views[open]??{}} onView={v=>save({...views,[open]:v})} onClose={()=>show(null)} onAction={(kind,value)=>window.action=[kind,value]}/>}
     </main>
    }
    i18n.use(initReactI18next).init({lng:'zh',resources:{zh:{translation:zh}}}).then(()=>createRoot(document.body).render(<Demo/>))
  `
      },
    },
  ],
  build: {
    outDir: process.argv[2],
    emptyOutDir: false,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: entry,
      output: { entryFileNames: 'main.js', assetFileNames: '[name][extname]' },
    },
  },
})
