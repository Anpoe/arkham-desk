import Floating from '../../components/Floating'
import FieldHelp from '../../components/FieldHelp'
import { useTranslation } from 'react-i18next'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import {
  LuSlidersHorizontal,
  LuFeather,
  LuEye,
  LuSettings,
  LuArrowLeft,
  LuDownload,
  LuUpload,
  LuBookOpen,
  LuDices,
  LuLibrary,
} from 'react-icons/lu'
import TableConfirmDialog, { type ConfirmOptions } from './TableConfirmDialog'
import ModelSettings from './ModelSettings'
import { defaults, mergePrompts, useTable, type Prompts, type System } from './store'
import '../../components/settings/settings.css'
import { ghostBtn } from '../../components/characters/characterStyles'
import './table-settings.css'
const options: Record<string, string[]> = {
  信息披露: ['宽松', '标准', '克制', '硬核'],
  叙事篇幅: ['简短', '适中', '详细'],
  剧情节奏: ['舒缓', '适中', '紧凑'],
  规则严格度: ['宽松', '适中', '严格'],
  剧情自由度: ['严格模组', '灵活模组', '自由沙盒'],
  恐怖程度: ['无', '轻微', '适中', '强烈'],
  队友主动性: ['被动', '适中', '主动'],
  叙事人称: ['第一人称', '第二人称', '第三人称'],
  行动建议: ['不显示', '按需显示', '始终显示'],
}
const disclosureHelp =
  '宽松会多描述可见细节，标准交代显眼异常，克制随调查展开，硬核严格考虑视角、知识和时间成本。所有模式均保留秘密。'
const styles: Record<string, Prompts> = {
  经典守秘人: {
    叙事文风: '克制地交代可观察到的细节，逐层暴露不合常理的迹象，留给调查员推理。',
    剧情节奏: '舒缓',
  },
  宇宙恐怖: {
    叙事文风: '借尺度错位、陌生的几何和不可靠的感官暗示人类认知的局限。',
    恐怖程度: '强烈',
  },
  电影叙事: {
    叙事文风: '用远景建立空间，用特写突出行动结果。对话简短，场景转换利落。',
    剧情节奏: '紧凑',
  },
  写实主义: {
    叙事文风: '语言朴素具体，考虑距离、光照、时间和行为的实际代价。',
    规则严格度: '严格',
  },
  经典地下城主: { 叙事文风: '明确描述探索路径、掩体和危险征兆，鼓励队伍协作和创造性解法。' },
  史诗奇幻: {
    叙事文风: '让遗迹、传说与当下的抉择相互呼应，突出英雄行动的深远影响。',
    叙事篇幅: '详细',
  },
  轻松欢乐: { 叙事文风: '以人物间的反差和俏皮对白营造轻松的冒险氛围。', 恐怖程度: '无' },
}
export default function TableSettings() {
  const { modules, settings, saveSettings, saveModule } = useTable()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const m = modules.find((x) => x.id === params.get('module'))
  const scope = (['coc', 'dnd'].find((s) => params.get('system') === s) ?? 'global') as
    System | 'global'
  const inherited = mergePrompts(
    m || scope !== 'global' ? settings.global : undefined,
    m && settings[m.system]
  )
  const values = (m ? m.prompts : settings[scope]) ?? {}

  const current = values
  const effective = mergePrompts(inherited, current)
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const set = (k: string, v: string) => {
    setDraft({ ...current, [k]: v })
    setMessage('')
  }
  function setDraft(next: Prompts) {
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v.trim()))
    if (m) saveModule({ ...m, prompts: clean })
    else saveSettings({ ...settings, [scope]: clean })
  }
  async function load(file: File) {
    try {
      if (file.size > 200000) throw Error()
      const obj = JSON.parse(await file.text())
      if (
        !obj ||
        typeof obj !== 'object' ||
        !Object.keys(obj).length ||
        Object.entries(obj).some(
          ([k, v]) =>
            !Object.hasOwn(defaults, k) ||
            typeof v !== 'string' ||
            (options[k] && v && !options[k].includes(v))
        )
      )
        throw Error()
      setDraft(obj)
      setMessage('已导入')
    } catch {
      setMessage('无法导入，请选择有效的提示词 JSON 文件。')
    }
  }
  const [confirmOpts, setConfirmOpts] = useState<ConfirmOptions | null>(null)
  const { t } = useTranslation()
  const navRef = useRef<HTMLElement>(null)
  const [tab, setTab] = useState(params.get('tab') === 'model' ? '模型服务' : '带团风格')
  useEffect(() => {
    document.title = t('tableSettings.title') + ' - ARKHAM'
  }, [t])
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const reveal = () => {
      const current = nav.querySelector<HTMLElement>('[aria-current="page"]')
      if (!current || nav.scrollWidth <= nav.clientWidth) return
      const item = current.getBoundingClientRect()
      const frame = nav.getBoundingClientRect()
      if (item.left < frame.left || item.right > frame.right)
        nav.scrollLeft += item.left - frame.left - (frame.width - item.width) / 2
    }
    reveal()
    window.addEventListener('resize', reveal)
    return () => window.removeEventListener('resize', reveal)
  }, [tab, t])
  useEffect(() => {
    const q = params.get('tab')
    if (q === 'model') setTab('模型服务')
    else if (q === 'style') setTab('带团风格')
  }, [params])
  const sections = [
    { title: '带团风格', label: 'tableSettings.style', Icon: LuSlidersHorizontal },
    { title: '提示词', label: 'tableSettings.prompts', Icon: LuFeather },
    { title: '预设管理', label: 'tableSettings.presets', Icon: LuLibrary },
    { title: '生效预览', label: 'tableSettings.preview', Icon: LuEye },
    { title: '模型服务', label: 'tableSettings.model', Icon: LuSettings },
  ]
  const presets = settings.presets ?? {}
  return (
    <div className="settings-page ts-page fade-in">
      <aside className="settings-aside">
        <div className="ts-row">
          <button
            title={t('tableSettings.back')}
            aria-label={t('tableSettings.back')}
            onClick={() => void (window.history.length > 1 ? navigate(-1) : navigate('/play'))}
          >
            <LuArrowLeft />
          </button>
          <p className="settings-title">{t('tableSettings.title')}</p>
        </div>
        {tab !== '模型服务' && (
          <div className="ts-scope">
            <span>
              <label htmlFor="ts-scope">{t('tableSettings.scope')}</label>
              <FieldHelp label={t('tableSettings.scope')} text={t('tableSettings.inheritHelp')} />
            </span>
            <select
              id="ts-scope"
              value={m ? 'm:' + m.id : scope}
              onChange={(e) => {
                const v = e.target.value

                setMessage('')
                setParams(
                  v.startsWith('m:') ? { module: v.slice(2) } : v === 'global' ? {} : { system: v },
                  { replace: true }
                )
              }}
            >
              <option value="global">全局默认</option>
              <option value="coc">COC 7 版</option>
              <option value="dnd">D&D 5e</option>
              {modules.map((x) => (
                <option key={x.id} value={'m:' + x.id}>
                  {x.title} · {x.system === 'coc' ? 'COC' : 'D&D'}
                </option>
              ))}
            </select>
          </div>
        )}
        <nav ref={navRef} className="ts-nav">
          {sections.map(({ title, Icon, label }) => (
            <button
              key={title}
              className="settings-nav-link"
              aria-current={tab === title ? 'page' : undefined}
              onClick={() => setTab(title)}
            >
              <Icon />
              {t(label)}
            </button>
          ))}
        </nav>
        <div className="ts-links">
          <Link to="/prep" style={ghostBtn}>
            <LuBookOpen />
            备团
          </Link>
          <Link to="/play" style={ghostBtn}>
            <LuDices />
            AI 带团
          </Link>
        </div>
      </aside>
      <section className="settings-main">
        {tab === '模型服务' ? (
          <ModelSettings prep={params.get('feature') === 'prep'} />
        ) : (
          <>
            <header className="settings-header">
              <div>
                <h1>{t(sections.find((s) => s.title === tab)!.label)}</h1>
                <div className="settings-header-description">
                  {m
                    ? m.title
                    : scope === 'global'
                      ? '全局默认'
                      : scope === 'coc'
                        ? 'COC 7 版'
                        : 'D&D 5e'}{' '}
                  · {t('tableSettings.inherit')}
                </div>
              </div>
            </header>
            <Floating text={message} />
            <div key={tab} className="fade-in">
              {(tab === '带团风格' || tab === '预设管理') && (
                <div className="ts-presets">
                  <div className="ts-row">
                    <LuLibrary />
                    主持预设{' '}
                    <select
                      aria-label="套用预设"
                      value=""
                      onChange={(e) => {
                        const key = e.target.value
                        if (!key) return
                        setDraft(
                          key.startsWith('p:')
                            ? { ...presets[key.slice(2)] }
                            : { ...current, ...styles[key] }
                        )
                        setName(key.startsWith('p:') ? key.slice(2) : '')
                        setMessage('已套用预设')
                      }}
                    >
                      <option value="">套用预设</option>
                      <optgroup label="内置风格">
                        {Object.keys(styles).map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </optgroup>
                      <optgroup label="我的预设">
                        {Object.keys(presets).map((k) => (
                          <option value={'p:' + k} key={k}>
                            {k}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>
                  <div className="ts-sample">{effective.叙事文风}</div>
                </div>
              )}
              {tab === '带团风格' && (
                <section>
                  <h2>叙事与互动</h2>
                  <div className="ts-options">
                    {' '}
                    {Object.entries(options).map(([k, values]) => (
                      <label
                        key={k}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        {k}
                        <select
                          aria-label={k}
                          title={k === '信息披露' ? disclosureHelp : undefined}
                          aria-description={k === '信息披露' ? disclosureHelp : undefined}
                          value={current[k] ?? ''}
                          onChange={(e) => set(k, e.target.value)}
                        >
                          <option value="">继承 · {inherited[k]}</option>
                          {values.map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </section>
              )}
              {tab === '提示词' && (
                <div className="ts-inputs">
                  {' '}
                  {Object.keys(defaults)
                    .filter((k) => !options[k])
                    .map((k) => (
                      <label key={k}>
                        {k}
                        <textarea
                          aria-label={k}
                          style={{ marginTop: 6, marginBottom: 0 }}
                          rows={4}
                          placeholder={inherited[k] || '可选'}
                          value={current[k] ?? ''}
                          onChange={(e) => set(k, e.target.value)}
                        />
                      </label>
                    ))}
                </div>
              )}
              {tab === '预设管理' && (
                <div className="ts-row">
                  {' '}
                  <input
                    aria-label="预设名称"
                    placeholder="预设名称"
                    value={name}
                    maxLength={60}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button
                    disabled={!name.trim()}
                    onClick={() => {
                      const k = name.trim()
                      if (Object.hasOwn(presets, k)) {
                        setConfirmOpts({
                          title: '覆盖同名预设',
                          message: `预设「${k}」已存在，确定要用当前配置覆盖它吗？`,
                          confirmLabel: '覆盖保存',
                          onConfirm: () => {
                            saveSettings({ ...settings, presets: { ...presets, [k]: effective } })
                            setMessage('已保存预设')
                          },
                        })
                        return
                      }
                      saveSettings({ ...settings, presets: { ...presets, [k]: effective } })
                      setMessage('已保存预设')
                    }}
                  >
                    另存预设
                  </button>
                  {Object.hasOwn(presets, name) && (
                    <button
                      onClick={() =>
                        setConfirmOpts({
                          title: '删除预设',
                          message: `确定删除预设「${name}」吗？`,
                          confirmLabel: '删除',
                          danger: true,
                          onConfirm: () => {
                            const next = { ...presets }
                            delete next[name]
                            saveSettings({ ...settings, presets: next })
                            setName('')
                          },
                        })
                      }
                    >
                      删除预设
                    </button>
                  )}
                  <input
                    type="file"
                    hidden
                    ref={upload}
                    accept=".json"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void load(file)
                      e.target.value = ''
                    }}
                  />
                  <button onClick={() => upload.current?.click()}>
                    <LuUpload />
                    导入
                  </button>
                  <button
                    onClick={() => {
                      const a = document.createElement('a')
                      a.href = URL.createObjectURL(
                        new Blob([JSON.stringify(effective, null, 2)], { type: 'application/json' })
                      )
                      a.download = (name || '跑团提示词') + '.json'
                      a.click()
                      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                    }}
                  >
                    <LuDownload />
                    导出
                  </button>
                </div>
              )}
              {tab === '生效预览' && (
                <div className="ts-list">
                  {' '}
                  {Object.entries(effective)
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <p key={k} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                        <strong>{k}　</strong>
                        {v}
                      </p>
                    ))}
                </div>
              )}
            </div>
            <div className="ts-row ts-actions">
              {' '}
              <button
                onClick={() =>
                  setConfirmOpts({
                    title: '全部恢复继承',
                    message: '确定清空当前范围的所有自定义风格与提示词，恢复为继承上级默认设置吗？',
                    confirmLabel: '恢复继承',
                    danger: true,
                    onConfirm: () => {
                      setDraft({})
                      setMessage('已恢复继承默认设置')
                    },
                  })
                }
              >
                全部恢复继承
              </button>
            </div>
          </>
        )}
      </section>
      <TableConfirmDialog options={confirmOpts} onClose={() => setConfirmOpts(null)} />
    </div>
  )
}
