import {
  dbPromise,
  type KnowledgeRelation,
  type KnowledgeRelationType,
  type NoteKnowledgeRelation,
} from './db'

/** 建立笔记与知识点的关联；重复调用不会产生重复记录。 */
export async function linkNoteToKnowledge(
  noteId: string,
  knowledgeId: string
): Promise<NoteKnowledgeRelation> {
  const db = await dbPromise
  const tx = db.transaction(['notes', 'knowledge', 'noteKnowledgeRelations'], 'readwrite')
  const noteStore = tx.objectStore('notes')
  const pointStore = tx.objectStore('knowledge')
  const relationStore = tx.objectStore('noteKnowledgeRelations')

  const [note, point] = await Promise.all([
    noteStore.get(noteId),
    pointStore.get(knowledgeId),
  ])
  if (!note || !point) {
    tx.abort()
    throw new Error('笔记或知识点不存在，无法建立关联')
  }

  const relation: NoteKnowledgeRelation = {
    id: `${noteId}::${knowledgeId}`,
    noteId,
    knowledgeId,
    createdAt: Date.now(),
  }
  await relationStore.put(relation)
  await pointStore.put({
    ...point,
    sourceNoteIds: Array.from(new Set([...(point.sourceNoteIds ?? []), noteId])),
    updatedAt: Date.now(),
  })
  await tx.done
  return relation
}

export async function unlinkNoteFromKnowledge(
  noteId: string,
  knowledgeId: string
): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction(['knowledge', 'noteKnowledgeRelations'], 'readwrite')
  await tx.objectStore('noteKnowledgeRelations').delete(`${noteId}::${knowledgeId}`)

  const point = await tx.objectStore('knowledge').get(knowledgeId)
  if (point) {
    await tx.objectStore('knowledge').put({
      ...point,
      sourceNoteIds: (point.sourceNoteIds ?? []).filter(id => id !== noteId),
      updatedAt: Date.now(),
    })
  }
  await tx.done
}

export async function getKnowledgeIdsByNote(noteId: string): Promise<string[]> {
  const db = await dbPromise
  const rows = await db.getAllFromIndex('noteKnowledgeRelations', 'by-noteId', noteId)
  return rows.map(row => row.knowledgeId)
}

export async function getNoteIdsByKnowledge(knowledgeId: string): Promise<string[]> {
  const db = await dbPromise
  const rows = await db.getAllFromIndex('noteKnowledgeRelations', 'by-knowledgeId', knowledgeId)
  return rows.map(row => row.noteId)
}

/** 知识点关系有方向；sourceId 是关系起点。 */
export async function linkKnowledgePoints(input: {
  sourceId: string
  targetId: string
  type: KnowledgeRelationType
  note?: string
}): Promise<KnowledgeRelation> {
  if (input.sourceId === input.targetId) {
    throw new Error('知识点不能与自身建立关系')
  }

  const db = await dbPromise
  const [source, target] = await Promise.all([
    db.get('knowledge', input.sourceId),
    db.get('knowledge', input.targetId),
  ])
  if (!source || !target) throw new Error('待关联的知识点不存在')

  const relation: KnowledgeRelation = {
    id: `${input.sourceId}::${input.targetId}::${input.type}`,
    sourceId: input.sourceId,
    targetId: input.targetId,
    type: input.type,
    note: input.note?.trim() || undefined,
    createdAt: Date.now(),
  }
  await db.put('knowledgeRelations', relation)
  return relation
}

export async function unlinkKnowledgePoints(
  sourceId: string,
  targetId: string,
  type: KnowledgeRelationType
): Promise<void> {
  const db = await dbPromise
  await db.delete('knowledgeRelations', `${sourceId}::${targetId}::${type}`)
}

export async function getRelationsForKnowledge(
  knowledgeId: string
): Promise<KnowledgeRelation[]> {
  const db = await dbPromise
  const [outgoing, incoming] = await Promise.all([
    db.getAllFromIndex('knowledgeRelations', 'by-sourceId', knowledgeId),
    db.getAllFromIndex('knowledgeRelations', 'by-targetId', knowledgeId),
  ])
  const rows = new Map<string, KnowledgeRelation>()
  for (const relation of [...outgoing, ...incoming]) rows.set(relation.id, relation)
  return [...rows.values()]
}
