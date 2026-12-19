import { it, expect, vi } from 'vitest'
import { act, bindSettings, defaults, mergePrompts, type Module, type Session } from './store'
import api from '../../api/client'
it('inherits individual blank fields from the most specific parent', () => {
  const merged = mergePrompts(
    { 叙事文风: '简短', 人物扮演: '沉默' },
    { 叙事文风: '哥特', 带团风格: '探索' },
    { 叙事文风: '  ', 人物扮演: '多疑' }
  )
  expect(merged).toMatchObject({
    叙事文风: '哥特',
    带团风格: '探索',
    人物扮演: '多疑',
    规则执行: defaults.规则执行,
  })
  expect(mergePrompts({ 叙事文风: '简短' }, undefined, { 叙事文风: '' }).叙事文风).toBe('简短')
})
it('sends effective preferences without raw source, snapshots or personal notes', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({})
  try {
    const m: Module = {
      title: '书房',
      id: 'm',
      entries: [],
      source: 'private pdf',
      system: 'coc',
      prompts: { 叙事文风: '', 人物扮演: '朴实' },
    }
    bindSettings(m, { global: { 叙事文风: '简练' }, dnd: { 叙事文风: '史诗' } })
    const s: Session = {
      title: 'a',
      id: 'a',
      mode: 'solo',
      moduleId: 'm',
      state: { scene: '厅', actors: [], time: '', known: [], goals: [] },
      turns: [
        { role: 'user', text: '私人推理XYZ', note: true },
        { role: 'user', text: '你好', witnesses: ['a'], favorite: true },
      ],
    }
    await act(m, s, '观察', 'play')
    expect(post).toHaveBeenCalledWith(
      '/table/act',
      expect.objectContaining({
        session: expect.objectContaining({ turns: [expect.objectContaining({ witnesses: ['a'] })] }),
        prompts: expect.objectContaining({ 信息披露: '标准', 叙事文风: '简练', 人物扮演: '朴实' }),
      }),
      {signal: undefined}
    )
    expect(JSON.stringify(post.mock.calls)).not.toMatch(/私人推理XYZ|private pdf|favorite/)
  } finally {
    post.mockRestore()
  }
})


it('keeps play preferences out of all preparation tasks',async()=>{
  const {parseModule,indexModule,proofModule,reviewModule}=await import('./store')
  const post=vi.spyOn(api,'post').mockResolvedValue({entries:[]})
  const m=bindSettings({id:'demo',title:'城堡',system:'dnd',entries:[],prompts:{剧情自由度:'自由发挥'}},{global:{叙事文风:'偏好只用于主持'}})
  try{
    await indexModule(m,'原文',[])
    await parseModule(m,'原文',[],'world')
    await proofModule(m,'原文',[])
    await reviewModule(m,'核对人物','原文')
    expect(post).toHaveBeenCalledTimes(4)
    for(const [,data] of post.mock.calls)expect(data).toMatchObject({prompts:{}})
    expect(JSON.stringify(post.mock.calls)).not.toMatch(/自由发挥|偏好只用于主持/)
  }finally{post.mockRestore()}
})
