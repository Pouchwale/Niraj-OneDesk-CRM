/** Matches a name as typed, or as a sheet has it, to someone in the CRM. */

import { accountMatchName } from '../../shared/staff-names'

/** A person to match a typed name against. */
export interface NamedPerson {
  id: string
  full_name: string
}

const clean = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The responsible person as stored: a user id when the name is someone in the
 * CRM (full name or first name, any case), otherwise the text as written.
 */
export function resolveResponsible(text: string | null | undefined, shown: readonly NamedPerson[]): string | null {
  const typed = (text ?? '').trim()
  if (!typed) return null
  const wanted = clean(typed)
  // Picked from the list: the name as it is shown.
  const picked = shown.filter((p) => clean(p.full_name) === wanted)
  if (picked.length === 1) return picked[0].id
  // Typed or from a sheet: the old names, as before (shared/staff-names.ts).
  const people = shown.map((p) => ({ ...p, full_name: accountMatchName(p.id, p.full_name) }))
  const byId = people.find((p) => p.id === typed)
  if (byId) return byId.id
  const byName = people.find((p) => clean(p.full_name) === wanted)
  if (byName) return byName.id
  const byFirst = people.filter((p) => clean(p.full_name).split(' ')[0] === wanted)
  if (byFirst.length === 1) return byFirst[0].id
  // "Disha A", "Disha c": first name and the start of the surname.
  const [first, last] = wanted.split(' ')
  if (first && last && wanted.split(' ').length === 2) {
    const byInitial = people.filter((p) => {
      const [f, ...rest] = clean(p.full_name).split(' ')
      return f === first && rest.join(' ').startsWith(last)
    })
    if (byInitial.length === 1) return byInitial[0].id
  }
  return typed.replace(/\s+/g, ' ')
}
