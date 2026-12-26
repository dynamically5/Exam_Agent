
interface Env {
  DEEPSEEK_API_KEY: string
  APP_ACCESS_TOKEN: string
}

interface OcrPage {
  index: number
  text: string
  finish_reason: string
}

interface OcrApiResponse {
  page_count?: number
  pages?: OcrPage[]
  error?: {
    message?: string
  }
}

function jsonResponse(
  data: unknown,
  status = 200
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  })
}

export async function handleOcr(
  request: Request,
  env: Env
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(
      { success: false, message: '只支持 POST 请求' },
      405
    )
  }

  // 检查 Worker 密钥
  if (!env.DEEPSEEK_API_KEY || !env.APP_ACCESS_TOKEN) {
    return jsonResponse(
      { success: false, message: 'Worker 密钥配置不完整' },
      500
    )
  }

  // 验证访问令牌
  const authorization = request.headers.get('Authorization')

  if (authorization !== `Bearer ${env.APP_ACCESS_TOKEN}`) {
    return jsonResponse(
      { success: false, message: '访问令牌无效或缺失' },
      401
    )
  }

  // 读取上传的图片
  let formData: FormData

  try {
    formData = await request.formData()
  } catch {
    return jsonResponse(
      { success: false, message: '无法读取上传文件' },
      400
    )
  }

  const file = formData.get('file')

  if (!(file instanceof File)) {
    return jsonResponse(
      { success: false, message: '请上传图片文件' },
      400
    )
  }

  // 当前阶段只接受常见图片格式
  const allowedTypes = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
  ])

  if (!allowedTypes.has(file.type)) {
    return jsonResponse(
      { success: false, message: '目前只支持 JPG、PNG 和 WebP 图片' },
      400
    )
  }

  // 应用层限制为 10 MiB
  const maxSize = 10 * 1024 * 1024

  if (file.size > maxSize) {
    return jsonResponse(
      { success: false, message: '图片不能超过 10 MiB' },
      413
    )
  }

  // 构造 DeepSeek OCR 请求
  const upstreamForm = new FormData()

  upstreamForm.append('purpose', 'rich_layout_recognition')
  upstreamForm.append('file', file, file.name || 'note-image.png')

  try {
    const response = await fetch(
      'https://api.deepseek.com/v1/tools/ocr',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
        },
        body: upstreamForm,
        signal: AbortSignal.timeout(180000),
      }
    )

    let result: OcrApiResponse

    try {
      result = await response.json() as OcrApiResponse
    } catch {
      return jsonResponse(
        { success: false, message: 'OCR 服务返回了无法解析的内容' },
        502
      )
    }

    if (!response.ok) {
      console.error('DeepSeek OCR 错误：', result.error)

      return jsonResponse(
        {
          success: false,
          message: result.error?.message ||
            `OCR 服务请求失败（HTTP ${response.status}）`,
        },
        502
      )
    }

    if (!Array.isArray(result.pages) || result.pages.length === 0) {
      return jsonResponse(
        { success: false, message: 'OCR 没有识别出有效内容' },
        502
      )
    }

    const text = result.pages
      .map((page) => page.text || '')
      .join('\n\n')

    return jsonResponse({
      success: true,
      text,
      pageCount: result.page_count ?? result.pages.length,
      pages: result.pages,
    })
  } catch (error) {
    console.error('OCR 请求失败：', error)

    return jsonResponse(
      {
        success: false,
        message: error instanceof Error &&
          error.name === 'TimeoutError'
          ? 'OCR 识别超时，请尝试上传更小的图片。'
          : '无法连接 DeepSeek OCR 服务，请检查网络后重试。',
      },
      502
    )
  }
}
