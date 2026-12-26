import { openDB, type DBSchema } from 'idb'

export interface Conversation {
  id: string
  title: string
  subject: string
  createdAt: number
  updatedAt: number
}

export interface ChatMessage {
  id: string
  conversationId: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
}

export type NoteStatus = 'pending' | 'reviewed'

export interface StudyNote {
  id: string
  title: string
  subject: string
  knowledgeTags: string[]
  imageBlob: Blob | null
  ocrText: string
  correctedText: string
  status: NoteStatus
  chapterId?: string
  createdAt: number
  updatedAt: number
}

export interface KnowledgePoint {
  id: string
  title: string
  subject: string
  content: string
  tags: string[]
  /** 兼容旧代码；正式关系以 noteKnowledgeRelations 为准 */
  sourceNoteIds: string[]
  chapterId?: string
  createdAt: number
  updatedAt: number
}

export type WrongQuestionSource = 'generated' | 'manual'
export interface WrongQuestion {
  id: string; subject: string; chapterId?: string; chapterName?: string; chapterPath?: string[]; title: string; question: string
  type: string; difficulty: string; answer: string; explanation: string
  gradingCriteria: string; knowledgePoints: string[]; source: WrongQuestionSource
  sourceQuestionId?: string; masteryStatus?: 'pending' | 'reviewing' | 'mastered'; createdAt: number; updatedAt: number
}

export interface PracticeRecord {
  id: string
  questionId: string
  questionTitle: string
  subject: string
  chapterName?: string
  answerImage: Blob
  recognizedAnswer: string
  gradingResult: string
  score: number | null
  judgment: 'correct' | 'partial' | 'incorrect' | 'unknown'
  createdAt: number
}
export interface StudyChapter {
  id: string
  subject: string
  name: string
  parentId: string | null
  order: number
  createdAt: number
  updatedAt: number
}

export interface NoteKnowledgeRelation {
  id: string
  noteId: string
  knowledgeId: string
  createdAt: number
}

export type KnowledgeRelationType =
  | 'prerequisite'
  | 'next'
  | 'similar'
  | 'confusable'
  | 'application'

export interface KnowledgeRelation {
  id: string
  sourceId: string
  targetId: string
  type: KnowledgeRelationType
  note?: string
  createdAt: number
}

interface ExamAgentDB extends DBSchema {
  practiceRecords: {
    key: string
    value: PracticeRecord
    indexes: { 'by-questionId': string; 'by-createdAt': number }
  }
  conversations: {
    key: string
    value: Conversation
    indexes: { 'by-updatedAt': number }
  }
  messages: {
    key: string
    value: ChatMessage
    indexes: { 'by-conversationId': string }
  }
  notes: {
    key: string
    value: StudyNote
    indexes: {
      'by-subject': string
      'by-updatedAt': number
      'by-status': NoteStatus
      'by-chapterId': string
    }
  }
  knowledge: {
    key: string
    value: KnowledgePoint
    indexes: {
      'by-subject': string
      'by-updatedAt': number
      'by-chapterId': string
    }
  }
  chapters: {
    key: string
    value: StudyChapter
    indexes: {
      'by-subject': string
      'by-parentId': string
    }
  }
  noteKnowledgeRelations: {
    key: string
    value: NoteKnowledgeRelation
    indexes: {
      'by-noteId': string
      'by-knowledgeId': string
    }
  }
  wrongQuestions: {
    key: string; value: WrongQuestion
    indexes: { 'by-subject': string; 'by-chapterId': string; 'by-createdAt': number; 'by-sourceQuestionId': string }
  }
  knowledgeRelations: {
    key: string
    value: KnowledgeRelation
    indexes: {
      'by-sourceId': string
      'by-targetId': string
      'by-type': KnowledgeRelationType
    }
  }
}

export const dbPromise = openDB<ExamAgentDB>('exam-agent-db', 5, {
  async upgrade(db, oldVersion, _newVersion, tx) {
    if (!db.objectStoreNames.contains('conversations')) {
      const store = db.createObjectStore('conversations', { keyPath: 'id' })
      store.createIndex('by-updatedAt', 'updatedAt')
    }

    if (!db.objectStoreNames.contains('messages')) {
      const store = db.createObjectStore('messages', { keyPath: 'id' })
      store.createIndex('by-conversationId', 'conversationId')
    }

    if (!db.objectStoreNames.contains('notes')) {
      const store = db.createObjectStore('notes', { keyPath: 'id' })
      store.createIndex('by-subject', 'subject')
      store.createIndex('by-updatedAt', 'updatedAt')
      store.createIndex('by-status', 'status')
    }

    if (!db.objectStoreNames.contains('knowledge')) {
      const store = db.createObjectStore('knowledge', { keyPath: 'id' })
      store.createIndex('by-subject', 'subject')
      store.createIndex('by-updatedAt', 'updatedAt')
    }

    // 为已存在的 v2 表补充新索引；不会删除或重建原表。
    const notesStore = tx.objectStore('notes')
    if (!notesStore.indexNames.contains('by-chapterId')) {
      notesStore.createIndex('by-chapterId', 'chapterId')
    }

    const knowledgeStore = tx.objectStore('knowledge')
    if (!knowledgeStore.indexNames.contains('by-chapterId')) {
      knowledgeStore.createIndex('by-chapterId', 'chapterId')
    }

    if (!db.objectStoreNames.contains('chapters')) {
      const store = db.createObjectStore('chapters', { keyPath: 'id' })
      store.createIndex('by-subject', 'subject')
      store.createIndex('by-parentId', 'parentId')
    }

    if (!db.objectStoreNames.contains('noteKnowledgeRelations')) {
      const store = db.createObjectStore('noteKnowledgeRelations', { keyPath: 'id' })
      store.createIndex('by-noteId', 'noteId')
      store.createIndex('by-knowledgeId', 'knowledgeId')
    }

    if (!db.objectStoreNames.contains('wrongQuestions')) {
      const store = db.createObjectStore('wrongQuestions', { keyPath: 'id' })
      store.createIndex('by-subject', 'subject')
      store.createIndex('by-chapterId', 'chapterId')
      store.createIndex('by-createdAt', 'createdAt')
      store.createIndex('by-sourceQuestionId', 'sourceQuestionId')
    }
    if (!db.objectStoreNames.contains('practiceRecords')) {
      const store = db.createObjectStore('practiceRecords', { keyPath: 'id' })
      store.createIndex('by-questionId', 'questionId')
      store.createIndex('by-createdAt', 'createdAt')
    }

    if (!db.objectStoreNames.contains('knowledgeRelations')) {
      const store = db.createObjectStore('knowledgeRelations', { keyPath: 'id' })
      store.createIndex('by-sourceId', 'sourceId')
      store.createIndex('by-targetId', 'targetId')
      store.createIndex('by-type', 'type')
    }

    // v2 -> v3：旧笔记和知识点放入各自学科的“未分类”章节。
    // 同时把旧 sourceNoteIds 转成正式的多对多关系记录。
    // v2 -> v3：迁移旧笔记、知识点和笔记关联。
    if (oldVersion > 0 && oldVersion < 3) {
      const chapterStore = tx.objectStore('chapters')
      const noteStore = tx.objectStore('notes')
      const pointStore = tx.objectStore('knowledge')
      const relationStore = tx.objectStore('noteKnowledgeRelations')

      const chapterIds = new Map<string, string>()
      const now = Date.now()

      const defaultChapterId = async (subject: string): Promise<string> => {
        const normalizedSubject = subject || '未指定学科'
        const cached = chapterIds.get(normalizedSubject)

        if (cached) return cached

        const id = `uncategorized-${encodeURIComponent(normalizedSubject)}`

        await chapterStore.put({
          id,
          subject: normalizedSubject,
          name: '未分类',
          parentId: null,
          order: 0,
          createdAt: now,
          updatedAt: now,
        })

        chapterIds.set(normalizedSubject, id)
        return id
      }

      // 迁移旧笔记
      let noteCursor = await noteStore.openCursor()

      while (noteCursor) {
        const note = noteCursor.value as StudyNote

        if (!note.chapterId) {
          const chapterId = await defaultChapterId(note.subject)
          await noteCursor.update({
            ...note,
            chapterId,
          })
        }

        noteCursor = await noteCursor.continue()
      }

      // 迁移旧知识点及其笔记关联
      let pointCursor = await pointStore.openCursor()

      while (pointCursor) {
        const point = pointCursor.value as KnowledgePoint

        if (!point.chapterId) {
          const chapterId = await defaultChapterId(point.subject)

          await pointCursor.update({
            ...point,
            chapterId,
          })
        }

        for (const noteId of point.sourceNoteIds ?? []) {
          await relationStore.put({
            id: `${noteId}::${point.id}`,
            noteId,
            knowledgeId: point.id,
            createdAt: point.updatedAt || now,
          })
        }

        pointCursor = await pointCursor.continue()
      }
    }
  },
})
