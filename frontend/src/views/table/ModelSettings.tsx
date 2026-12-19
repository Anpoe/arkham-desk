import { useState } from 'react'
import ModelForm from './ModelForm'
const features = {
  global: '全局默认',
  prep: '备团',
  play: '带团',
  character: '角色卡生成',
  vision: '图片识别',
}
export default function ModelSettings({ prep }: { prep: boolean }) {
  const [scope, setScope] = useState(prep ? 'prep' : 'global')
  return (
    <div className="fade-in">
      <div className="ts-row ts-features">
        {Object.entries(features).map(([id, title]) => (
          <button key={id} aria-pressed={scope === id} onClick={() => setScope(id)}>
            {title}
          </button>
        ))}
      </div>
      <ModelForm key={scope} scope={scope} />
    </div>
  )
}
