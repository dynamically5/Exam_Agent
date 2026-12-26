import { dbPromise, type StudyNote } from './db'

export async function createNote(
  note: Omit<StudyNote, 'id' | 'createdAt' | 'updatedAt'>
): Promise<StudyNote> {
  const db = await dbPromise
  const now = Date.now()
  const newNote: StudyNote = {
    ...note,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  }
  await db.add('notes', newNote)
  return newNote
}

export async function getNotes(): Promise<StudyNote[]> {
  const db = await dbPromise
  const notes = await db.getAll('notes')
  return notes.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getNotesBySubject(subject: string): Promise<StudyNote[]> {
  const db = await dbPromise
  return db.getAllFromIndex('notes', 'by-subject', subject)
}

export async function getNotesByChapter(chapterId: string): Promise<StudyNote[]> {
  const db = await dbPromise
  return db.getAllFromIndex('notes', 'by-chapterId', chapterId)
}

export async function getNoteById(id: string): Promise<StudyNote | undefined> {
  const db = await dbPromise
  return db.get('notes', id)
}

export async function updateNote(
  id: string,
  updates: Partial<Omit<StudyNote, 'id' | 'createdAt'>>
): Promise<StudyNote | null> {
  const db = await dbPromise
  const existing = await db.get('notes', id)
  if (!existing) return null

  const updatedNote: StudyNote = {
    ...existing,
    ...updates,
    updatedAt: Date.now(),
  }
  await db.put('notes', updatedNote)
  return updatedNote
}

/** 删除笔记时清理其关系，不删除关联知识点。 */
export async function deleteNote(id: string): Promise<void> {
  const db = await dbPromise
  const tx = db.transaction(
    ['notes', 'knowledge', 'noteKnowledgeRelations'],
    'readwrite'
  )
  await tx.objectStore('notes').delete(id)

  const relationStore = tx.objectStore('noteKnowledgeRelations')
  const relations = await relationStore.index('by-noteId').getAll(id)
  for (const relation of relations) {
    await relationStore.delete(relation.id)
    const point = await tx.objectStore('knowledge').get(relation.knowledgeId)
    if (point) {
      await tx.objectStore('knowledge').put({
        ...point,
        sourceNoteIds: (point.sourceNoteIds ?? []).filter(noteId => noteId !== id),
        updatedAt: Date.now(),
      })
    }
  }
  await tx.done
}

export async function searchNotes(keyword: string): Promise<StudyNote[]> {
  const db = await dbPromise
  const notes = await db.getAll('notes')
  const query = keyword.trim().toLowerCase()
  if (!query) return notes

  return notes.filter(note =>
    note.title.toLowerCase().includes(query) ||
    note.ocrText.toLowerCase().includes(query) ||
    note.correctedText.toLowerCase().includes(query) ||
    note.knowledgeTags.some(tag => tag.toLowerCase().includes(query))
  )
}
