import { parentPort, workerData } from 'node:worker_threads'
import type { TagRequest } from '../shared/fileTags'
import type { TagAccess } from './fileTagIdentity'
import { FileTagDatabase } from './fileTagDatabase'
import { openTagDatabase } from './fileTagSchema'

const db = openTagDatabase(workerData)
const tags = new FileTagDatabase(db)
parentPort!.on('close', () => db.close())
parentPort!.on('message', ({ id, request, access }: { id: number; request: TagRequest; access: TagAccess }) => {
  try {
    parentPort!.postMessage({ id, result: tags.execute(request, access) })
  } catch (error) {
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  }
})
