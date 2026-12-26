import { dbPromise, type KnowledgePoint } from './db'

export async function createKnowledgePoint(
  point: Omit<KnowledgePoint, 'id' | 'createdAt' | 'updatedAt'>
): Promise<KnowledgePoint> {
  const db = await dbPromise
  const now = Date.now()
  const newPoint: KnowledgePoint = {
    ...point,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  }
  await db.add('knowledge', newPoint)
  return newPoint
}

export async function getKnowledgePoints(): Promise<KnowledgePoint[]> {
  const db = await dbPromise
  const points = await db.getAll('knowledge')
  return points.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getKnowledgeBySubject(subject: string): Promise<KnowledgePoint[]> {
  const db = await dbPromise
  return db.getAllFromIndex('knowledge', 'by-subject', subject)
}

export async function getKnowledgeByChapter(chapterId: string): Promise<KnowledgePoint[]> {
  const db = await dbPromise
  return db.getAllFromIndex('knowledge', 'by-chapterId', chapterId)
}

export async function getKnowledgeById(id: string): Promise<KnowledgePoint | undefined> {
  const db = await dbPromise
  return db.get('knowledge', id)
}

export async function updateKnowledgePoint(
  id: string,
  updates: Partial<Omit<KnowledgePoint, 'id' | 'createdAt'>>
): Promise<KnowledgePoint | null> {
  const db = await dbPromise
  const existing = await db.get('knowledge', id)
  if (!existing) return null

  const updatedPoint: KnowledgePoint = {
    ...existing,
    ...updates,
    updatedAt: Date.now(),
  }
  await db.put('knowledge', updatedPoint)
  return updatedPoint
}

/** 删除知识点时同步清理笔记关联和知识点之间的关系。 */
export async function deleteKnowledgePoint(id: string): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction(
    ['knowledge', 'noteKnowledgeRelations', 'knowledgeRelations'],
    'readwrite'
  )
  await tx.objectStore('knowledge').delete(id)

  const noteLinks = await tx.objectStore('noteKnowledgeRelations')
    .index('by-knowledgeId').getAll(id)
  for (const link of noteLinks) {
    await tx.objectStore('noteKnowledgeRelations').delete(link.id)
  }

  const relationStore = tx.objectStore('knowledgeRelations')
  const [outgoing, incoming] = await Promise.all([
    relationStore.index('by-sourceId').getAll(id),
    relationStore.index('by-targetId').getAll(id),
  ])
  const relationIds = new Set([...outgoing, ...incoming].map(item => item.id))
  for (const relationId of relationIds) {
    await relationStore.delete(relationId)
  }
  await tx.done
}

export async function searchKnowledge(keyword: string): Promise<KnowledgePoint[]> {
  const db = await dbPromise
  const points = await db.getAll('knowledge')
  const query = keyword.trim().toLowerCase()
  if (!query) return points

  return points.filter(point =>
    point.title.toLowerCase().includes(query) ||
    point.content.toLowerCase().includes(query) ||
    point.tags.some(tag => tag.toLowerCase().includes(query))
  )
}

/** 优先读取正式关系表，同时兼容旧 sourceNoteIds 字段。 */
export async function getKnowledgeByNoteId(noteId: string): Promise<KnowledgePoint[]> {
  const db = await dbPromise
  const links = await db.getAllFromIndex('noteKnowledgeRelations', 'by-noteId', noteId)
  const ids = new Set(links.map(link => link.knowledgeId))
  const points = await db.getAll('knowledge')
  return points.filter(point =>
    ids.has(point.id) || (point.sourceNoteIds ?? []).includes(noteId)
  )
}
