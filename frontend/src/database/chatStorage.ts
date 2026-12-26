
import {
  dbPromise,
  type Conversation,
  type ChatMessage,
} from './db'

// 保持原来的类型导出，避免影响 App.tsx
export type { Conversation, ChatMessage }

// 获取全部对话，按照最近更新时间排序
export async function getConversations() {
  const db = await dbPromise

  const conversations = await db.getAll('conversations')

  return conversations.sort(
    (a, b) => b.updatedAt - a.updatedAt
  )
}

// 创建新对话
export async function createConversation(
  subject: string
): Promise<Conversation> {
  const now = Date.now()

  const conversation: Conversation = {
    id: crypto.randomUUID(),
    title: '新对话',
    subject,
    createdAt: now,
    updatedAt: now,
  }

  const db = await dbPromise

  await db.put('conversations', conversation)

  return conversation
}

// 根据对话 ID 获取消息
export async function getMessages(
  conversationId: string
) {
  const db = await dbPromise

  const messages = await db.getAllFromIndex(
    'messages',
    'by-conversationId',
    conversationId
  )

  return messages.sort(
    (a, b) => a.createdAt - b.createdAt
  )
}

// 保存消息
export async function saveMessage(
  message: ChatMessage
) {
  const db = await dbPromise

  await db.put('messages', message)
}

// 更新对话标题或学科
export async function updateConversation(
  id: string,
  updates: Partial<
    Pick<Conversation, 'title' | 'subject'>
  >
) {
  const db = await dbPromise

  const existing = await db.get('conversations', id)

  if (!existing) {
    return null
  }

  const updated: Conversation = {
    ...existing,
    ...updates,
    updatedAt: Date.now(),
  }

  await db.put('conversations', updated)

  return updated
}

// 删除对话及其关联的全部消息
export async function deleteConversation(id: string) {
  const db = await dbPromise

  const tx = db.transaction(
    ['conversations', 'messages'],
    'readwrite'
  )

  const messageStore = tx.objectStore('messages')

  const messageKeys = await messageStore
    .index('by-conversationId')
    .getAllKeys(id)

  await Promise.all(
    messageKeys.map((key) => messageStore.delete(key))
  )

  await tx.objectStore('conversations').delete(id)

  await tx.done
}
