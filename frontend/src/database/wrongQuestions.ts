import { dbPromise, type WrongQuestion } from './db'

export async function createWrongQuestion(input: Omit<WrongQuestion, 'id' | 'createdAt' | 'updatedAt'>): Promise<WrongQuestion> {
  const db = await dbPromise
  if (input.sourceQuestionId) {
    const existing = await db.getFromIndex('wrongQuestions', 'by-sourceQuestionId', input.sourceQuestionId)
    if (existing) return existing
  }
  const now = Date.now()
  const item: WrongQuestion = { ...input, id: crypto.randomUUID(), createdAt: now, updatedAt: now }
  await db.add('wrongQuestions', item)
  return item
}
export async function getWrongQuestions(): Promise<WrongQuestion[]> {
  const db = await dbPromise
  return (await db.getAll('wrongQuestions')).sort((a, b) => b.updatedAt - a.updatedAt)
}
export async function updateWrongQuestion(id: string, updates: Partial<Omit<WrongQuestion, 'id' | 'createdAt'>>): Promise<WrongQuestion | null> {
  const db = await dbPromise
  const current = await db.get('wrongQuestions', id)
  if (!current) return null
  const updated = { ...current, ...updates, updatedAt: Date.now() }
  await db.put('wrongQuestions', updated)
  return updated
}
export async function deleteWrongQuestion(id: string): Promise<void> {
  const db = await dbPromise
  const records = await db.getAllFromIndex('practiceRecords', 'by-questionId', id)
  const tx = db.transaction(['wrongQuestions', 'practiceRecords'], 'readwrite')
  const deletions = [tx.objectStore('wrongQuestions').delete(id), ...records.map(record => tx.objectStore('practiceRecords').delete(record.id))]
  await Promise.all(deletions)
  await tx.done
}


export async function savePracticeRecord(input: Omit<import('./db').PracticeRecord, 'id' | 'createdAt'>): Promise<import('./db').PracticeRecord> {
  const db = await dbPromise
  const record: import('./db').PracticeRecord = { ...input, id: crypto.randomUUID(), createdAt: Date.now() }
  await db.add('practiceRecords', record)
  return record
}

export async function getPracticeRecords(): Promise<import('./db').PracticeRecord[]> {
  const db = await dbPromise
  return (await db.getAll('practiceRecords')).sort((a, b) => b.createdAt - a.createdAt)
}

export async function getPracticeRecordsByQuestion(questionId: string): Promise<import('./db').PracticeRecord[]> {
  const db = await dbPromise
  return (await db.getAllFromIndex('practiceRecords', 'by-questionId', questionId)).sort((a, b) => b.createdAt - a.createdAt)
}
