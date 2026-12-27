import { z } from 'zod'

export const tagFields = { genre: 'Genre', tags: 'My Tags' } as const
export type TagField = keyof typeof tagFields
export const TAG_BATCH_SIZE = 512
export const TAG_NAME_LIMIT = 256
const MAX_SELECTION = 100_000

export function tagName(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ')
}

export function tagKey(value: string): string {
  return tagName(value).toUpperCase().normalize('NFC')
}

export function distinctTags(values: readonly string[]): string[] {
  const names = new Map<string, string>()
  for (const value of values) {
    const key = tagKey(value)
    if (key && !names.has(key)) names.set(key, tagName(value))
  }
  return [...names.values()]
}

const name = z.string().transform(tagName).pipe(z.string().min(1).max(TAG_NAME_LIMIT).regex(/^[^\0]+$/))
const names = z.array(name).max(512).refine(values => distinctTags(values).length === values.length)
const path = z.string().min(1).max(32767).regex(/^[^\0]+$/)
const stamp = z.string().min(1).max(65536)
const choice = z.object({ genre: names.nullable(), tags: names }).strict()
const file = z.object({ path, stamp, choice }).strict()
const revision = z.number().int().nonnegative()
export const fileTagRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read'), paths: z.array(path).max(TAG_BATCH_SIZE) }).strict(),
  z.object({ action: z.literal('capture'), paths: z.array(path).min(1).max(MAX_SELECTION) }).strict(),
  z.object({ action: z.literal('apply'), revision, files: z.array(file).min(1).max(MAX_SELECTION) }).strict(),
  z.object({ action: z.literal('list') }).strict(),
  z.object({ action: z.literal('manage'), revision, id: z.number().int().positive(), name: name.nullable() }).strict(),
  z.object({ action: z.literal('undo'), revision }).strict()
])

export type TagRequest = z.infer<typeof fileTagRequest>
export type TagChoice = z.infer<typeof choice>
export type TagFile = z.infer<typeof file>
export interface TagValue {
  id: number
  field: TagField
  name: string
  count: number
}
export interface TagResult {
  revision: number
  undoCount: number | null
  files: TagFile[]
  values?: TagValue[]
  incomplete?: boolean
}

export function fileGenres(embedded?: string[], personal?: TagChoice): string[] | undefined {
  return personal?.genre ?? embedded
}

export function sameChoice(a: TagChoice, b: TagChoice): boolean {
  const same = (x: string[], y: string[]) =>
    x.length === y.length && x.every((v, i) => tagKey(v) === tagKey(y[i]!))
  return same(a.tags, b.tags) && (a.genre === b.genre || (!!a.genre && !!b.genre && same(a.genre, b.genre)))
}
