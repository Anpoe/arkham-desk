import { newActor, uid } from './playHelpers'
import type { Entry, Mode, Module, Session, State, Turn } from './store'

export const exampleId = 'example-foghorn-1926'
const clues: Entry[] = [
  {
    id: 'ticket',
    kind: '线索',
    name: '半张船票',
    text: '背面有三个针孔，末班船的乘客编号是 17。票角粘着红蜡。',
    links: [{ to: 'record', label: '红蜡来自录音筒' }],
  },
  {
    id: 'record',
    kind: '线索',
    name: '红蜡筒',
    text: '刻着「试音 17」。每转一圈，海底就传来一遍同样的求救声。',
    links: [{ to: 'switch', label: '由蓝线驱动' }],
  },
  {
    id: 'switch',
    kind: '线索',
    name: '配线图',
    text: '蓝线通向海底扩音器，白线接灯塔。两路共用一只保险闸。',
  },
]
export const exampleModule: Module = {
  id: exampleId,
  title: '雾号里的第十七人 · 示例',
  system: 'coc',
  entries: [
    {
      id: 'dock',
      kind: '地点',
      name: '白礁码头',
      text: '1926 年冬。渡轮即将进港，失踪三年的报务员阿岚却在雾里请求靠岸。',
    },
    {
      id: 'brother',
      kind: '人物',
      name: '周守灯',
      text: '看守灯塔的老人，阿岚的哥哥。说谎时会把食指藏进袖口。',
    },
    ...clues,
    {
      id: 'truth',
      kind: '秘密',
      name: '借声者',
      secret: true,
      text: '海里的东西能模仿录音。周守灯想再听妹妹叫他一声，无意间把渡轮引向暗礁。切断蓝线或取走蜡筒能解除诱航。熄灯则需另设灯标。',
    },
  ],
}
export function exampleSession(mode: Mode): Session {
  const assist = mode === 'assist'
  const party = mode === 'party'
  const me = newActor('coc', assist ? '主持人' : '沈遥')
  me.persona = assist ? '负责线下团的场景调度' : '港务局调查员，曾在电台修理收音机。'
  me.items = assist ? ['主持手册'] : ['手电筒', '绝缘钳']
  const mate = newActor('coc', '陈潮')
  mate.persona = '退役水手，熟悉港内航道，怕黑。'
  mate.items = ['信号灯']
  let state: State = {
    actors: party ? [me, mate] : [me],
    scene: '白礁码头',
    time: '23:40',
    known: [],
    goals: ['让末班渡轮安全入港'],
  }
  const turns: Turn[] = []
  function ask(text: string) {
    turns.push({ role: 'user', speaker: me.name, text, before: state })
  }
  function reply(text: string, speaker?: string) {
    turns.push({ role: 'assistant', text, speaker })
  }
  function find(i: number, scene: string, time: string) {
    const clue = clues[i]
    turns.push({
      role: 'system',
      speaker: '调查记录',
      text: '线索 · ' + clue.name,
      favorite: i === 1,
    })
    state = { ...state, scene, time, known: [...state.known, clue] }
  }
  if (assist) {
    ask('玩家都到齐了。给我一段能直接朗读的开场，先别揭露真相。')
    reply(
      '「码头的钟慢了三分钟。你们手里的表刚指向十一点四十，雾里就有人喊：十七码头，放下跳板！老船工松了缆绳。这里总共只有四个泊位。」\n\n停一下，让玩家决定先问船工还是去找喊话的人。'
    )
    ask('他们决定分头行动。一个人翻值班簿，一个人去问船工。')
    reply(
      '交替切镜头。值班簿里夹着半张船票。船工听见纸响才肯说：「阿岚每回验完票，都拿针扎三个眼。」让两人交换发现。'
    )
  } else {
    ask('我去白礁码头接末班船。雾这么大，先听听船在哪边。')
    reply(
      '「十七码头，放下跳板！」女人的声音从水下钻出来。\n\n老船工把缆绳掉进了海里。你数了数岸边的木桩，这里总共只有四个泊位。远处，渡轮的两盏舷灯正慢慢转向礁石。'
    )
    if (party)
      reply('我认得这声音。阿岚沉船那晚，我就在救生艇上。你去翻簿子，我拿灯叫船减速。', '陈潮')
    ask('我翻开值班簿，找她最后一次出航的记录。')
    reply(
      '三年前的那一页夹着半张船票。三个针孔透出灯光，你的拇指沾上了一点红蜡。楼上突然响起一阵发条声。'
    )
  }
  find(0, '灯塔楼梯', '23:45')
  if (assist) {
    ask('侦查失败，不能让整团卡在楼梯。怎么处理？')
    reply(
      '照样让他们听到红蜡筒的循环声。代价是多花五分钟，渡轮已经越过第一座浮标。周守灯赶到门口，护住机器。'
    )
  } else {
    ask('我循着声音上楼，照一下机器的铭牌。')
    turns.push({ role: 'system', speaker: '侦查', text: '1D100 = 28 / 60 · 困难成功' })
    reply(
      '铜针下转着一只红蜡筒，铭牌写着「试音 17」。每逢铜针跳回起点，水底就有人喊放下跳板。第三遍，那个声音加了一句：「哥，我冷。」\n\n周守灯挡在门口，食指缩进袖子里。'
    )
    if (party) reply('船长回灯了，他说听见两个领航员。沈遥，咱们得让其中一个闭嘴。', '陈潮')
  }
  find(1, '灯塔机房', '23:50')
  ask(assist ? '他们想拉总闸。怎么公平提示代价？' : '我不碰闸刀，先看电箱盖内侧。')
  reply(
    assist
      ? '摊开配线图，明确告诉他们白线接灯塔，蓝线通海底。若仍拉总闸，就让岸上的人用信号灯救船。'
      : '电箱盖上贴着配线图。蓝线通海底，白线接塔灯。两根线都压在同一把闸刀下。窗外，最后一座浮标消失在船头。'
  )
  find(2, '灯塔机房', '23:56')
  if (assist) {
    ask('玩家拉闸了，岸上的人用车灯打信号，领航检定成功。帮我收尾。')
    reply(
      '「车灯掠过海面，渡轮船头擦着浮标转了过去。黑暗中，老人把一只空铁盒递给你们。盒盖上贴着阿岚小时候的照片。」\n\n结算：全船获救，塔灯待修。把蜡筒去向留给玩家决定。'
    )
  } else if (party) {
    ask('陈潮，去阳台引航！我说服老人把蜡筒亲手取下来。')
    reply('我怕黑，你可千万别拉闸。……看见了！船长在跟我的灯走。', '陈潮')
    reply(
      '「最后听一次，行吗？」老人问。你们一起等到那声「哥」。他抬起铜针，把蜡筒捧在了掌心。\n\n渡轮靠岸时，陈潮的灯还在抖。老人第一次伸出食指，在起雾的玻璃上写下妹妹的名字。'
    )
  } else {
    ask('我用绝缘钳剪断蓝线，保留塔灯。')
    reply(
      '钳口合拢。海上的呼喊断在半个字上。白光扫过礁石，渡轮缓慢转舵，汽笛响了两声。\n\n周守灯坐在地板上，把发条倒回开头。这回，蜡筒里只有一个年轻女人在笑：「哥，试音的时候别说话。」'
    )
  }
  state = {
    ...state,
    scene: '尾声 · 白礁码头',
    time: '次日 00:10',
    goals: [],
    summary:
      '渡轮安全入港。' +
      (assist
        ? '全塔停电，车灯引航。'
        : party
          ? '陈潮引航，老人取下蜡筒。'
          : '蓝线已断，塔灯仍亮。'),
  }
  return {
    id: uid(),
    moduleId: exampleId,
    exampleLength: turns.length,
    mode,
    state,
    turns,
    title: assist ? '熄灯后的判定' : party ? '两盏信号灯' : '剪断蓝线',
  }
}
