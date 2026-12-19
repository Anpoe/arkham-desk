import type { Schema } from '../../api'
import type { Translate } from '../../i18n'

type Pack = Pick<Schema<'CataloguePack'>, 'pack_id' | 'schema_id' | 'description'>

export function contentPackDescription(pack: Pack, t: Translate) {
  const { pack_id: id, schema_id: sheet, description = '' } = pack
  if (
    (id === 'dnd-5e-srd-5-1' && sheet === 'dnd-5e-2014') ||
    (id === 'dnd-5e-srd' && sheet === 'dnd-5e-2024')
  ) {
    return t(`contentPacks.packDescriptions.${id}`, { defaultValue: description })
  }
  return description
}
