import { dbPromise, type StudyChapter } from './db'

export async function createChapter(input: {
  subject: string
  name: string
  parentId?: string | null
}): Promise<StudyChapter> {
  const name = input.name.trim()
  if (!name) throw new Error('章节名称不能为空')

  const db = await dbPromise
  const parentId = input.parentId ?? null

  if (parentId) {
    const parent = await db.get('chapters', parentId)
    if (!parent || parent.subject !== input.subject) {
      throw new Error('父章节不存在或不属于同一学科')
    }
  }

  const siblings = (await db.getAll('chapters')).filter(
    item => item.subject === input.subject && item.parentId === parentId
  )
  const now = Date.now()
  const chapter: StudyChapter = {
    id: crypto.randomUUID(),
    subject: input.subject,
    name,
    parentId,
    order: siblings.length,
    createdAt: now,
    updatedAt: now,
  }
  await db.add('chapters', chapter)
  return chapter
}

export async function getChapters(subject?: string): Promise<StudyChapter[]> {
  const db = await dbPromise
  const rows = subject
    ? await db.getAllFromIndex('chapters', 'by-subject', subject)
    : await db.getAll('chapters')
  return rows.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
}

export async function updateChapter(
  id: string,
  updates: Partial<Pick<StudyChapter, 'name' | 'parentId' | 'order'>>
): Promise<StudyChapter | null> {
  const db = await dbPromise
  const existing = await db.get('chapters', id)
  if (!existing) return null

  const parentId = updates.parentId === undefined ? existing.parentId : updates.parentId
  if (parentId === id) throw new Error('章节不能移动到自身下面')

  if (updates.name !== undefined && !updates.name.trim()) {
    throw new Error('章节名称不能为空')
  }

  if (parentId) {
    let ancestor = await db.get('chapters', parentId)
    if (!ancestor || ancestor.subject !== existing.subject) {
      throw new Error('父章节不存在或不属于同一学科')
    }
    while (ancestor) {
      if (ancestor.id === id) throw new Error('不能移动到自己的子章节下面')
      if (!ancestor.parentId) break
      ancestor = await db.get('chapters', ancestor.parentId)
    }
  }

  const updated: StudyChapter = {
    ...existing,
    ...updates,
    parentId,
    name: updates.name === undefined ? existing.name : updates.name.trim(),
    updatedAt: Date.now(),
  }
  await db.put('chapters', updated)
  return updated
}

/** 仅允许删除空章节；不会级联删除任何学习内容。 */
export async function deleteChapter(id: string): Promise<void> {
  const db = await dbPromise
  const chapter = await db.get('chapters', id)
  if (!chapter) return

  const [chapters, notes, points] = await Promise.all([
    db.getAll('chapters'),
    db.getAll('notes'),
    db.getAll('knowledge'),
  ])

  if (chapters.some(item => item.parentId === id)) {
    throw new Error('该章节仍有子章节，请先移动或删除子章节')
  }
  if (notes.some(item => item.chapterId === id)) {
    throw new Error('该章节仍有笔记，请先移动笔记')
  }
  if (points.some(item => item.chapterId === id)) {
    throw new Error('该章节仍有知识点，请先移动知识点')
  }
  await db.delete('chapters', id)
}
