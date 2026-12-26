type ChatMessageInput = {
  role: 'user' | 'assistant'
  content: string
}

type KnowledgeContext = {
  title: string
  subject: string
  content: string
}

type KnowledgePointContext = {
  title: string
  subject: string
  chapterPath: string
  chapterHierarchy: Array<{ level: number; chapterId: string; name: string; parentId: string | null }>
  content: string
  tags: string[]
  score: number
}

export type AnswerMode = 'strict_notes' | 'notes_expand' | 'free'

type ChatApiResponse = {
  success: boolean
  reply?: string
  message?: string
  model?: string
}

const workerUrl = import.meta.env.VITE_WORKER_URL as string | undefined
const accessToken = import.meta.env.VITE_APP_ACCESS_TOKEN as string | undefined

export async function sendChatMessage(
  messages: ChatMessageInput[],
  subject: string,
  knowledgeContext: KnowledgeContext[] = [],
  answerMode: AnswerMode = 'free',
  mistakeContext?: Record<string, unknown>,
  knowledgePointContext: KnowledgePointContext[] = []
): Promise<string> {
  if (!workerUrl) {
    throw new Error('未配置 Worker 地址，请检查 frontend/.env.local')
  }

  if (!accessToken) {
    throw new Error('未配置 Worker 访问令牌，请检查 frontend/.env.local')
  }

  const baseUrl = workerUrl.replace(/\/+$/, '')

  let response: Response

  try {
    response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        messages,
        subject,
        knowledgeContext,
        knowledgePointContext,
        answerMode,
        mistakeContext,
      }),
    })
  } catch {
    throw new Error(
      '无法连接 Worker。请确认 Worker 正在运行，地址和端口正确。'
    )
  }

  let result: ChatApiResponse

  try {
    result = await response.json() as ChatApiResponse
  } catch {
    throw new Error(
      `Worker 返回了无法解析的响应（HTTP ${response.status}）`
    )
  }

  if (!response.ok || !result.success) {
    throw new Error(
      result.message || `请求失败（HTTP ${response.status}）`
    )
  }

  if (typeof result.reply !== 'string' || !result.reply.trim()) {
    throw new Error('Worker 没有返回有效的 AI 回答。')
  }

  return result.reply
}