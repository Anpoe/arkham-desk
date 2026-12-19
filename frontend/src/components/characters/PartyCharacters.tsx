import CharacterGroupSection from './CharacterGroupSection'
import { useTranslation } from 'react-i18next'
import type { Schema } from '../../api'
import CharacterCard from './CharacterCard'
import { partyGroups, type CharacterSort } from './characterSort'

type CharacterSummary = Schema<'CharacterSummary'>

interface Props {
  characters: CharacterSummary[]
  sort: CharacterSort
}

/**
 * The other players' characters the user can read, one group per campaign.
 *
 * Kept apart from the user's own characters: a GM of three tables can read
 * dozens of sheets, and mixed in with their own those would bury them. Each
 * campaign folds away, and stays folded, so a table they only check on now
 * and then does not have to be scrolled past every visit.
 */
export default function PartyCharacters({ characters, sort }: Props) {
  const { t } = useTranslation()
  return (
    <>
      {partyGroups(characters, sort).map((group) => {
        return (
          <CharacterGroupSection
            key={group.key}
            prefKey="characterPartyCollapsed"
            groupId={group.key}
            heading={group.label || t('characters.noCampaign')}
            count={group.characters.length}
          >
            {group.characters.map((character) => (
              <CharacterCard
                key={character.id}
                character={character}
                headingLevel={4}
                showVersion={sort === 'sheet'}
                hideCampaign
              />
            ))}
          </CharacterGroupSection>
        )
      })}
    </>
  )
}
