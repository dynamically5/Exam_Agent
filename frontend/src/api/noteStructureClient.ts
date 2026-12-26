
type StructureResponse = {
  success: boolean
  structuredText?: string
  message?: string
}

const workerUrl = import.meta.env.VITE_WORKER_URL as string | undefined
const accessToken = import.meta.env.VITE_APP_ACCESS_TOKEN as string | undefined

export async function structureNoteText(
  rawText: string,
  subject: string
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
    response = await fetch(`${baseUrl}/api/notes/structure`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        rawText,
        subject,
      }),
    })
  } catch {
    throw new Error('无法连接笔记整理服务，请检查 Worker 是否正在运行。')
  }

  let result: StructureResponse

  try {
    result = await response.json() as StructureResponse
  } catch {
    throw new Error(`笔记整理服务返回了无法解析的响应（HTTP ${response.status}）`)
  }

  if (!response.ok || !result.success) {
    throw new Error(
      result.message || `AI 笔记整理失败（HTTP ${response.status}）`
    )
  }

  if (
    typeof result.structuredText !== 'string' ||
    !result.structuredText.trim()
  ) {
    throw new Error('AI 没有返回有效的结构化笔记。')
  }

  return result.structuredText
}
