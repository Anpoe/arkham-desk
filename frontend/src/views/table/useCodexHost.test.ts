import { companionDisplay, conversationRows, teamCardActors } from './companionDisplay'
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import api, { readTurnStream } from '../../api/client'
import { applyHostReply, hostPhase, manualTurn, useCodexHost } from './useCodexHost'
import { fork, newActor } from './playHelpers'
import { mergeSheet } from './sheet'
import type { Session, Turn } from './store'

it('handles split UTF-8 and multiple frames, never accepting an unfinished turn', async () => {
  const preview = vi.fn()
  const bytes = new TextEncoder().encode('{"preview":"瓦罗"}\n{"reply":{"text":"瓦罗笑了。"}}\n')
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 14))
      controller.enqueue(bytes.slice(14))
      controller.close()
    },
  }))
  await expect(readTurnStream(response, preview)).resolves.toEqual({ text: '瓦罗笑了。' })
  expect(preview).toHaveBeenCalledWith('瓦罗')
  await expect(readTurnStream(new Response('{"preview":"未完"}\n'), preview)).rejects.toMatchObject({ status: 502 })
  await expect(readTurnStream(new Response('{"status":409,"detail":"已停止"}\n'), preview)).rejects.toMatchObject({ status: 409 })
})

const game: Session = {
  id: 's',
  title: '钟楼',
  moduleId: 'm',
  mode: 'solo',
  codexHost: true,
  state: { actors: [newActor('coc', '安娜')], scene: '旧宅', time: '', known: [], goals: [] },
  turns: [{ hostKind: 'action', hostEvent: 'e', role: 'user', text: '调查门锁' }],
  hostPending: 'e',
}
const reply = {
  event: 'e',
  text: '发现划痕',
  scene: '走廊',
  clues: [{ name: '痕迹', text: '锁孔有新划痕' }],
  check: { skill: '聆听', target: 50, difficulty: 1 as const },
}

it.each([401, 403])('stops on a confirmed %i but preserves the seat across network errors', async (status) => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ grant: 'one' })
    .mockResolvedValueOnce({ grant: 'one' })
    .mockResolvedValueOnce({ active: [{ grant: 'one' }] })
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockRejectedValueOnce({ status })
  const save = vi.fn()
  const hook = renderHook(() => useCodexHost(game.id, save, async () => 1))
  try {
    await act(async () => {
      await hook.result.current.run({ ...game, hostPending: undefined }, new AbortController().signal)
    })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(post).toHaveBeenLastCalledWith('/table/host/connections', {})
    expect(hook.result.current.active).toBe(true)
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(hook.result.current.active).toBe(true)
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(hook.result.current.active).toBe(false)
    expect(post).toHaveBeenCalledTimes(5)
    expect(post).toHaveBeenLastCalledWith('/table/host', expect.objectContaining({ action: 'stop' }))
    expect(save).not.toHaveBeenCalled()
  } finally {
    hook.unmount()
    post.mockRestore()
  }
})

it('keeps manual changes reversible and rejects pending actions or invalid values', () => {
  const manual = { ...game, hostManual: true, codexHost: undefined, hostPending: undefined }
  expect(() => manualTurn(game, '主持', '旧回复')).toThrow()
  expect(() => manualTurn({ ...manual, hostPending: 'e' }, '主持', '抢答')).toThrow()
  expect(() => manualTurn(manual, '更正 HP', '-1')).toThrow()
  expect(() => manualTurn(manual, '更正 SAN', '100')).toThrow()
  const next = manualTurn(manual, '更正场景', '码头')
  expect(next.turns.at(-1)?.before?.scene).toBe('旧宅')
  expect(next.state.scene).toBe('码头')
  expect(manualTurn(next, '主持', '风停了。').turns.at(-1)?.speaker).toBe('手动主持')
  expect(() => manualTurn(next, '更正裁定', '沿用骰点')).toThrow()
  const checked: Session = { ...manual, turns: [
    { role: 'system', text: '聆听', hostKind: 'roll', hostDice: [20, 3] },
    { role: 'assistant', text: '门开了。' },
  ] }
  const fixed = manualTurn(checked, '更正裁定', '沿用骰点，额外听到雨声。')
  expect(fixed.turns.at(-1)?.text).toContain('第 1 条检定')
  expect(fixed.turns[0].hostDice).toEqual([20, 3])
  expect(fixed.state).toBe(checked.state)
})

it('applies a turn once, preserves its source state and clears host actions on fork', () => {
  const after = applyHostReply(game, reply)
  expect(after.state.known).toHaveLength(1)
  expect(after.state.discoveries?.痕迹).toMatchObject([
    { entryId: 'e-0', method: '调查', turn: 1, stage: '获得证据', holders: [game.state.actors[0].id] },
  ])
  expect(game.state.discoveries).toBeUndefined()
  expect(after.state.scene).toBe('走廊')
  expect(after.hostCheck).toEqual({ ...reply.check, actorId: game.state.actors[0].id })
  expect(game.state.known).toHaveLength(0)
  expect(() => applyHostReply(after, reply)).toThrow()
  expect(() => applyHostReply(game, { ...reply, event: 'old' })).toThrow()
  const copy = fork(after, 1, game.state)
  expect(copy.hostCheck).toBeUndefined()
  expect(copy.codexHost).toBeUndefined()
})

it('records only the public combat round alongside the narration', () => {
  const after = applyHostReply(game, { ...reply, clues: [], combatRound: 2 })
  expect(after.turns.at(-1)).toEqual({ role: 'system', text: '战斗 · 第 2 轮' })
  const end = applyHostReply(game, { ...reply, clues: [], combatRound: 0 })
  expect(end.turns.at(-1)?.text).toBe('战斗 · 已结束')
})

it('logs a stack once, exposes only public conditions and preserves the rollback point', () => {
  const actor = { ...game.state.actors[0], items: ['箭', '箭'] }
  const before = { ...game, state: { ...game.state, actors: [actor] } }
  const remove = { action: 'remove' as const, item: '箭', amount: 2 }
  const after = applyHostReply(before, { ...reply, inventory: [remove], conditions: { 耳鸣: 2 } })
  expect(after.state.actors[0].items).toEqual([])
  expect(after.turns.at(-1)?.text).toContain('消耗 · 箭 × 2')
  expect(after.turns.at(-1)?.text).not.toContain('移除')
  expect(after.state.actors[0].hostConditions).toEqual({ 耳鸣: 2 })
  expect(() => applyHostReply(before, { ...reply, inventory: [{ ...remove, amount: 3 }] })).toThrow()
  expect(fork(after, 0, before.state).state.actors[0].items).toEqual(['箭', '箭'])
  expect(actor.hostConditions).toBeUndefined()
})

it('saves citations, effects, temporary HP and a split loot pool with the original rollback point', () => {
  const ally = newActor('dnd', '乙')
  const pc = { ...newActor('dnd', '甲'), stats: { HP: 6, 临时HP: 4 } }
  const before = { ...game, state: { ...game.state, actors: [pc, ally] } }
  const transfers = [
    { source: 'new', destination: 'pool', item: '银币', before: 0, amount: 4 },
    { source: 'pool', destination: 'pc', item: '银币', before: 4, amount: 3 },
    { source: 'pc', destination: 'ally1', item: '银币', before: 3, amount: 1 },
  ]
  const after = applyHostReply(before, { ...reply, transfers, resources: { 临时HP: { before: 4, after: 0 } },
    effects: [{ name: '中毒', actions: 2, stat: 'HP', delta: -1 }], sources: [{ title: '测试', page: 2 }] })
  expect(after.state.loot).toEqual(['银币'])
  expect(after.state.actors.map(a => a.items.length)).toEqual([2, 1])
  expect(after.state.actors[0].stats.临时HP).toBe(0)
  expect(after.state.actors[0].hostEffects?.[0].name).toBe('中毒')
  expect(after.turns.at(-1)?.text).toContain('《测试》文件第 2 页')
  expect(() => applyHostReply(before, { ...reply, transfers: transfers.slice(1) })).toThrow()
  expect(ally.items).toEqual([])
  expect(pc.stats.临时HP).toBe(4)
})

it('keeps a private question out of the plot and preserves an outstanding roll', () => {
  const before: Session = {
    ...game,
    hostCheck: { ...reply.check, target: 20 },
    turns: [{ ...game.turns[0], hostKind: 'query', privateTo: 'player' }],
  }
  const after = applyHostReply(before, reply)
  expect(after.state).toBe(before.state)
  expect(after.turns.at(-1)?.privateTo).toBe('player')
  expect(after.hostCheck?.target).toBe(20)
})

it('keeps the active check and ignores any game effects when closing with a recap', () => {
  const before: Session = {
    ...game,
    hostCheck: reply.check,
    turns: [{ ...game.turns[0], hostKind: 'recap' }],
  }
  const after = applyHostReply(before, { ...reply, combatRound: 3 })
  expect(after.state).toBe(before.state)
  expect(after.hostCheck).toBe(before.hostCheck)
  expect(after.turns).toHaveLength(2)
  expect(after.turns.at(-1)?.speaker).toBe('本次回顾')
  expect(after.hostPending).toBeUndefined()
  expect(hostPhase(after, false, false)).toBe('本次已结束')
  expect(hostPhase(after, true, false)).toBe('等待检定')
  expect(hostPhase(game, false, false)).toBe('连接中断')
  expect(hostPhase(game, true, true)).toBe('主持回应中')
  expect(hostPhase({ ...game, hostPending: undefined }, false, false)).toBe('已暂停')
  expect(hostPhase({ ...game, hostPending: undefined }, true, false)).toBe('等待玩家')
})

it('settles resources and items on the branch, not the source card, including after refresh', () => {
  const link = {
    id: 'card',
    name: '安娜',
    stats: { HP: 10 },
    items: ['火柴', '火柴'],
    sections: {},
  }
  const actor = { ...game.state.actors[0], stats: link.stats, items: link.items, link }
  const before = { ...game, state: { ...game.state, actors: [actor] } }
  const effects = {
    ...reply,
    resources: { HP: { before: 10, after: 8 } },
    inventory: [
      { action: 'remove' as const, item: '火柴' },
      { action: 'add' as const, item: '提灯' },
    ],
  }
  const after = applyHostReply(before, effects)
  const current = mergeSheet(after.state.actors[0], actor)
  expect(current.stats.HP).toBe(8)
  expect(current.items).toEqual(['火柴', '提灯'])
  expect(current.link?.stats.HP).toBe(10)
  expect(current.link?.items).toEqual(['火柴', '火柴'])
  expect(current.hostBaseline?.HP).toBe(10)
  expect(after.turns.at(-1)?.text).toContain('HP 10 → 8')
  expect(after.turns.at(-1)?.text).toContain('移除 火柴')
  expect(after.hostCheck?.sheetId).toBe('card')
  expect(() => applyHostReply(after, effects)).toThrow()
  expect(() =>
    applyHostReply(before, { ...effects, resources: { HP: { before: 5, after: 3 } } })
  ).toThrow()
})

it('respects explicit NPC/party order and does not move private dialogue', () => {
  const dm = { role: 'assistant' as const, text: '门开了。\n\n守卫：「谁？」\n\n守卫：「请进。」', propIds: ['letter'] }
  const a = { role: 'assistant' as const, speakerId: 'a', text: '是我。', afterParagraphs: 2 }
  const b = { ...a, speakerId: 'b', text: '敲门。', afterParagraphs: 1 }
  const rows = conversationRows([dm, a, b])
  expect(rows.map(x => x.turn.text)).toEqual(['门开了。','敲门。','守卫：「谁？」','是我。','守卫：「请进。」'])
  expect(rows.filter(x => x.turn.propIds)).toHaveLength(1)
  expect(conversationRows([dm, { ...a, privateTo: 'a' }]).map(x => x.index)).toEqual([0,1])
})

it('does not merge ambiguous names, private replies, or identical lines from another turn', () => {
  const party = [{ id: 'pc', name: '老师' }, { id: 'a', name: '艾琳·甲' }, { id: 'b', name: '艾琳·乙' }]
  const dm = { role: 'assistant' as const, text: '艾琳：「等一下。」' }
  const mate = { role: 'assistant' as const, speakerId: 'a', text: '等一下。' }
  expect(companionDisplay([dm, mate], party)[0].text).toBe(dm.text)
  expect(companionDisplay([dm, { ...mate, privateTo: 'a' }], party.slice(0, 2))[0].text).toBe(dm.text)
  expect(companionDisplay([dm, { role: 'user', text: '什么？' }, mate], party.slice(0, 2))[0].text).toBe(dm.text)
})

it('attributes a public task to its actor without turning a proposal into a completed action', () => {
  const mate = newActor('coc', '学生')
  const s = { ...game, state: { ...game.state, actors: [...game.state.actors, mate] } }
  const act = (task: string) => applyHostReply(s, { ...reply, teamChanges: [{ actorId: mate.id, task }] })
  expect(act('建议 · 检查瓶子').turns.filter(t => t.speakerId)).toHaveLength(0)
  expect(act('完成 · 检查瓶子').turns[2]).toMatchObject({
    speakerId: mate.id, speaker: '学生', companion: { action: '完成 · 检查瓶子' },
  })
})

it('shows only the latest public proposal on the right card, including after a legacy save or rewind', () => {
  const mate = { ...newActor('dnd', '学生'), task: '建议 · 引见老师' }
  const other = { ...newActor('dnd', '学生'), task: '声明 · 放哨' }
  const party = [mate, other]
  const story: Turn[] = [
    { role: 'user', hostKind: 'action', text: '问问学生' },
    { role: 'assistant', text: '客人就在窗边。' },
    { role: 'assistant', speakerId: mate.id, text: '我认识他。 提议：引见老师' },
    { role: 'system', note: true, text: '笔记' },
    { role: 'user', hostKind: 'query', privateTo: 'player', text: '这里是哪？' },
    { role: 'assistant', privateTo: 'player', text: '酒馆' },
    { role: 'user', hostKind: 'recap', text: '回顾' },
    { role: 'assistant', speaker: '本次回顾', text: '到达酒馆。' },
  ]
  const cards = (turns: Turn[]) => teamCardActors(party, companionDisplay(turns, party))
  const pending: Turn = { role: 'user', hostKind: 'action', text: '好啊' }
  expect(cards([...story, pending])).toEqual(party)
  const advanced: Turn[] = [...story, pending, { role: 'assistant', text: '客人起身让座。' }]
  expect(cards(advanced)[0].task).toBeUndefined()
  const voice: Turn = { role: 'assistant', speakerId: mate.id, text: '提议：引见老师' }
  expect(cards([...advanced, { ...voice, privateTo: mate.id }, { ...voice, speakerId: other.id }])
    .map(a => a.task)).toEqual([undefined, other.task])
  expect(cards(story)[0].task).toBe('建议 · 引见老师')
})

it('replaces and clears a proposal without losing its original dialogue or creating a team action', () => {
  const mate = { ...newActor('coc', '医生'), task: '建议 · 敲门' }
  const s = { ...game, state: { ...game.state, actors: [...game.state.actors, mate] } }
  const next = applyHostReply(s, { ...reply, check: undefined,
    teamChanges: [{ actorId: mate.id, task: '建议 · 找钥匙' }],
    voices: [{ actorId: mate.id, text: '提议：找钥匙', witnesses: [],
      companion: { intent: '找钥匙', gesture: '', speech: '' } }],
  })
  expect(teamCardActors(next.state.actors, next.turns)[1].task).toBe('建议 · 找钥匙')
  const cleared = applyHostReply({ ...next, hostPending: 'next',
    turns: [...next.turns, { role: 'user', text: '开门', hostKind: 'action', hostEvent: 'next' }],
  }, { ...reply, event: 'next', teamChanges: [{ actorId: mate.id, task: '' }] })
  expect(cleared.state.actors[1].task).toBeFalsy()
  expect(cleared.turns.filter(t => t.speakerId).map(t => t.text)).toEqual(['提议：找钥匙'])
  expect(next.state.actors[1].task).toBe('建议 · 找钥匙')
})

it('keeps a duplicate-name companion check and resource changes on the bound actor', () => {
  const a = newActor('coc','艾琳')
  const b = newActor('coc','艾琳')
  const s = {...game,state:{...game.state,actors:[...game.state.actors,a,b]}}
  const updates = {...reply,check:{...reply.check,actorId:b.id},
    teamChanges:[{actorId:b.id,resources:{HP:{before:10,after:8}}}],
    voices:[{actorId:b.id,text:'我去放哨',witnesses:[a.id,b.id]}]}
  const next=applyHostReply(s,updates)
  expect(next.hostCheck?.actorId).toBe(b.id)
  expect(next.state.actors.map(x=>x.stats.HP)).toEqual([10,10,8])
  expect(next.turns[2].speakerId).toBe(b.id)
  expect(b.stats.HP).toBe(10)
  expect(()=>applyHostReply(s,{...updates,teamChanges:[{actorId:b.id,sheetId:'other'}]})).toThrow()
})

it('rejects a misdirected whisper and preserves the scene on delivery',()=>{
  const mate=newActor('coc','医生')
  const s={...game,state:{...game.state,actors:[...game.state.actors,mate]},
    turns:[{...game.turns[0],privateTo:mate.id}]}
  expect(()=>applyHostReply(s,reply)).toThrow()
  const next=applyHostReply(s,{...reply,speakerId:mate.id})
  expect(next.state).toBe(s.state)
  expect(next.turns.at(-1)?.privateTo).toBe(mate.id)
})


it('streams only provisional positions and commits the final board to the branch', async () => {
  const board = {scene:'旧宅',image:'floor',round:1,units:[
    {x:15,y:25,side:'玩家',token:null,active:true,down:false},
  ]}
  const frames = [{deployment:board},{reply:{deployment:{...board,round:2},event:'e',text:'站定',clues:[]}}]
  const onBoard = vi.fn()
  const result = await readTurnStream(new Response(frames.map(x=>JSON.stringify(x)+'\n').join('')),vi.fn(),onBoard)
  expect(onBoard).toHaveBeenCalledWith(board)
  const updated=applyHostReply(game,result as Parameters<typeof applyHostReply>[1])
  expect(updated.state.deployment?.round).toBe(2)
  expect(game.state.deployment).toBeUndefined()
})
