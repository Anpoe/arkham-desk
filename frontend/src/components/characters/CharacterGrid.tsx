import { useTranslation } from 'react-i18next'
import type { Schema } from '../../api'
import CharacterCard from './CharacterCard'
import { groupBySheet, groupCharacters, type CharacterSort } from './characterSort'
import CharacterGroupSection from './CharacterGroupSection'
import { cardGrid } from './characterStyles'

type CharacterSummary = Schema<'CharacterSummary'>

interface Props {
  /** Already in `sort` order. */
  characters: CharacterSummary[]
  sort: CharacterSort
  label: string
  onDelete: (character: CharacterSummary) => void
}

/**
 * The user's own characters as cards: grouped by sheet unless a grouped sort is selected.
 */
export default function CharacterGrid({ characters, sort, label, onDelete }: Props) {
  const { t } = useTranslation()

  const explicit = sort === 'system' || sort === 'campaign'
  const groups = explicit ? groupCharacters(characters, sort) : groupBySheet(characters)
  if (explicit || groups.length > 1) {
    const mode = explicit ? sort : 'sheet'
    const blank = sort === 'system' ? t('characters.noSystem') : t('characters.noCampaign')
    return (
      <>
        {groups.map((group) => {
          const heading = group.label || blank
          return (
            <CharacterGroupSection
              key={mode + ':' + group.key}
              groupId={group.key}
              prefKey={'characterGroupsCollapsed:' + mode}
              heading={heading}
              count={explicit ? undefined : group.characters.length}
            >
              {group.characters.map((character) => (
                <CharacterCard
                  key={character.id}
                  character={character}
                  headingLevel={4}
                  showVersion={sort === 'sheet'}
                  onDelete={onDelete}
                  // The heading already names it.
                  hideCampaign={sort === 'campaign'}
                />
              ))}
            </CharacterGroupSection>
          )
        })}
      </>
    )
  }

  return (
    <ul role="list" aria-label={label} style={cardGrid}>
      {characters.map((character) => (
        <CharacterCard
          key={character.id}
          character={character}
          onDelete={onDelete}
          showVersion={sort === 'sheet'}
        />
      ))}
    </ul>
  )
}
