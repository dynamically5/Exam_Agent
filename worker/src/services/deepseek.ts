
export interface DeepSeekMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

interface DeepSeekResponse {
  model?: string
  choices?: Array<{
    message?: {
      content?: string
    }
  }>
  error?: {
    message?: string
  }
}

const DEEPSEEK_API_URL =
  'https://api.deepseek.com/chat/completions'

const MODEL_NAME = 'deepseek-flash'

export async function callDeepSeek(
  apiKey: string,
  messages: DeepSeekMessage[]
): Promise<string> {
  const response = await fetch(DEEPSEEK_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL_NAME,
      messages,
      stream: false,
      thinking: {
        type: 'disabled',
      },
      max_tokens: 4096,
      temperature: 0.7,
    }),
  })

  const result = await response.json() as DeepSeekResponse

  if (!response.ok) {
    const message =
      result.error?.message || '未知 API 错误'

    throw new Error(
      `DeepSeek API 请求失败（HTTP ${response.status}）：${message}`
    )
  }

  const answer = result.choices?.[0]?.message?.content

  if (typeof answer !== 'string' || !answer.trim()) {
    throw new Error('DeepSeek 返回了空回答，请稍后重试。')
  }

  return answer
}
