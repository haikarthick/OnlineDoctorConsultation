import { useTranslation } from 'react-i18next'

/**
 * HP-035 (domain review A6): native Indian birds, snakes, turtles and lizards are protected wildlife and are often
 * sold as "finches" or "Other". One line under the breed picker of these species says so before anyone types one;
 * the server refuses a protected animal by name (services/WildlifeRule.ts). Used in every form that adds an animal,
 * a group or a sale listing.
 */
const WILD_PRONE = new Set(['parrot', 'finch', 'mynah', 'pigeon', 'bird', 'tortoise', 'turtle', 'gecko', 'chameleon', 'snake', 'lizard', 'other'])

export function WildlifeHint({ species }: { species: string }) {
  const { t } = useTranslation()
  if (!species || !WILD_PRONE.has(species.trim().toLowerCase())) return null
  return <span className="an-field-hint" data-testid="wildlife-hint">{t('animals.wildlifeHint')}</span>
}

export default WildlifeHint
