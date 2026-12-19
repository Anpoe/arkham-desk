import { LuIdCard, LuScanFace, LuTarget, LuEye, LuFileText } from 'react-icons/lu'
import type { Entry } from '../store'
import { RecordText } from './RecordText'
import { Disclosure } from './Disclosure'

export function RecordProfile({ entry: e }: { entry: Entry }) {
  const fields = [
    [LuIdCard, '身份', e.identity],
    [LuScanFace, '外貌', e.appearance],
    [LuTarget, '目标', e.goal],
  ] as const
  return (
    <div className="record-profile">
      {fields.some(([, , value]) => value) && (
        <dl>
          {fields.map(
            ([Icon, label, value]) =>
              value && (
                <div key={label}>
                  <dt>
                    <Icon />
                    {label}
                  </dt>
                  <dd>{value}</dd>
                </div>
              )
          )}
        </dl>
      )}
      {e.disclosure && (
        <div>
          <div className="record-heading">
            <LuEye />
            披露条件
          </div>
          <Disclosure value={e.disclosure} />
        </div>
      )}
      {!!e.text && (
        <div>
          {e.disclosure && !e.text.startsWith('【') && (
            <div className="record-heading">
              <LuFileText />
              条目内容
            </div>
          )}
          <RecordText text={e.text} />
        </div>
      )}
    </div>
  )
}
