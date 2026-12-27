import {
  distinctTags, fileGenres, sameChoice, TAG_NAME_LIMIT, tagKey, type TagField, type TagFile, type TagValue
} from '@shared/fileTags'

// Suggestions only: a genre becomes a personal value when someone actually saves it.
export const genrePresets = [
  'Acid House', 'Afro House', 'Afrobeats', 'Alternative', 'Ambient', 'Amapiano',
  'Bass House', 'Blues', 'Breakbeat', 'Breaks', 'Chillout', 'Classical', 'Country',
  'Dance', 'Dancehall', 'Deep House', 'Disco', 'Downtempo', 'Drum & Bass', 'Dub',
  'Dubstep', 'EDM', 'Electro', 'Electro House', 'Electronic', 'Electronica', 'Folk',
  'Funk', 'Garage', 'Gospel', 'Grime', 'Hard House', 'Hard Techno', 'Hardcore',
  'Hardstyle', 'Hip Hop', 'House', 'Indie', 'Jazz', 'Jungle', 'Latin', 'Lo-Fi',
  'Melodic House', 'Melodic Techno', 'Metal', 'Minimal', 'Nu Disco', 'Organic House',
  'Pop', 'Progressive House', 'Psytrance', 'Punk', 'R&B', 'Rap', 'Reggae', 'Reggaeton',
  'Rock', 'Soul', 'Soulful House', 'Soundtrack', 'Synthwave', 'Tech House', 'Techno',
  'Trance', 'Trap', 'Trip Hop', 'UK Garage', 'World'
] as const

export interface ValueChange {
  label: TagValue
  name: string | null
  action: 'Rename' | 'Merge' | 'Delete'
}

export interface EditableFile extends TagFile {
  embedded(): string[] | undefined
  followOnRevert?: boolean
}

export type TagEdit =
  | { action: 'add' | 'remove'; field: TagField; name: string }
  | { action: 'replace'; genres: string[] }
  | { action: 'reset' }

export function valuesOf(file: EditableFile, field: TagField): string[] {
  return field === 'tags' ? file.choice.tags : fileGenres(file.embedded(), file.choice) ?? []
}

export function needsFileGenres(files: EditableFile[]): boolean {
  return files.some(file => file.choice.genre === null && file.embedded() === undefined)
}

export function genreDraftError(files: EditableFile[]): string {
  const file = files.find(file => file.choice.genre?.some(name => name.length > TAG_NAME_LIMIT))
  return file
    ? `A genre on ${file.path} exceeds ${TAG_NAME_LIMIT} characters. Remove it or choose Use File Genre.`
    : ''
}

export function editFiles(files: EditableFile[], edit: TagEdit): EditableFile[] {
  if ('field' in edit && edit.field === 'genre' && needsFileGenres(files)) return files
  return files.map(file => {
    const choice = { ...file.choice }
    let followOnRevert = file.followOnRevert ?? choice.genre === null
    if (edit.action === 'reset') {
      choice.genre = null
      followOnRevert = true
    } else if (edit.action === 'replace') {
      choice.genre = distinctTags(edit.genres)
      followOnRevert = false
    } else {
      const values = valuesOf(file, edit.field)
      const matches = (value: string): boolean => tagKey(value) === tagKey(edit.name)
      if (values.some(matches) === (edit.action === 'add')) return file
      choice[edit.field] = edit.action === 'add' ? [...values, edit.name] : values.filter(value => !matches(value))
      // Adding and then removing a draft value shouldn't silently pin the file's list.
      if (edit.field === 'genre' && followOnRevert && sameChoice(choice, { ...choice, genre: file.embedded() ?? [] })) {
        choice.genre = null
      }
    }
    return { ...file, choice, followOnRevert }
  })
}

export function countTags(lists: Iterable<string[]>): { name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>()
  for (const values of lists) {
    for (const name of values) {
      const key = tagKey(name)
      const value = counts.get(key)
      if (value) value.count++
      else counts.set(key, { name, count: 1 })
    }
  }
  return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function distinctFiles(paths: string[]): string[] {
  return [...new Map(paths.map(path => [path.toLowerCase(), path])).values()]
}
