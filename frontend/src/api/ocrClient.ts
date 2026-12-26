
type OcrApiResponse = {
  success: boolean
  text?: string
  pageCount?: number
  message?: string
}

const workerUrl = import.meta.env.VITE_WORKER_URL as string | undefined
const accessToken = import.meta.env.VITE_APP_ACCESS_TOKEN as string | undefined

/**
 * 清理 DeepSeek OCR 返回的版面标记。
 * 只移除结构标记和坐标，不主动改写数学公式。
 */
export function cleanOcrText(rawText: string): string {
  return rawText
    // 移除类似 <|ref|>、<|/ref|>、<|box|>、<|/box|> 的结构标签
    .replace(/<\|\/?[a-zA-Z_][a-zA-Z0-9_]*\|>/g, '')

    // 移除类似 [[327,197,670,226]] 的版面坐标
    .replace(
      /\[\[\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*\]\]/g,
      ''
    )

    // 清理每行首尾空白
    .split('\n')
    .map((line) => line.trim())
    // 合并连续空行，保留段落间距
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    // 清理连续空格，但不改变换行
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

export async function recognizeNoteImage(
  file: File
): Promise<{
  text: string
  cleanedText: string
  pageCount: number
}> {
  if (!workerUrl) {
    throw new Error('未配置 Worker 地址，请检查 frontend/.env.local')
  }

  if (!accessToken) {
    throw new Error('未配置 Worker 访问令牌，请检查 frontend/.env.local')
  }

  const baseUrl = workerUrl.replace(/\/+$/, '')
  const formData = new FormData()

  formData.append('file', file)

  let response: Response

  try {
    response = await fetch(`${baseUrl}/api/ocr`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: formData,
    })
  } catch {
    throw new Error('无法连接 OCR 服务，请检查 Worker 是否正在运行。')
  }

  let result: OcrApiResponse

  try {
    result = await response.json() as OcrApiResponse
  } catch {
    throw new Error(`OCR 服务返回了无法解析的响应（HTTP ${response.status}）`)
  }

  if (!response.ok || !result.success) {
    throw new Error(result.message || `OCR 识别失败（HTTP ${response.status}）`)
  }

  if (typeof result.text !== 'string') {
    throw new Error('OCR 服务没有返回有效的识别文本。')
  }

  return {
    text: result.text,
    cleanedText: cleanOcrText(result.text),
    pageCount: result.pageCount ?? 1,
  }
}
