import { handleStructureNote } from './routes/structureNote'
import { handleChat } from './routes/chat'
import { handleOcr } from './routes/ocr'

interface Env {
  ALLOWED_ORIGIN: string
  DEEPSEEK_API_KEY: string
  APP_ACCESS_TOKEN: string
}

function jsonResponse(
  data: unknown,
  status: number,
  headers: Headers
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers,
  })
}

export default {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const origin = request.headers.get('Origin')
    const allowedOrigin =
      env.ALLOWED_ORIGIN || 'http://localhost:5173'

    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Vary': 'Origin',
    })

    // 只允许配置好的前端来源
    if (origin && origin !== allowedOrigin) {
      return jsonResponse(
        { success: false, message: '请求来源不被允许' },
        403,
        headers
      )
    }

    if (origin === allowedOrigin) {
      headers.set('Access-Control-Allow-Origin', allowedOrigin)
      headers.set(
        'Access-Control-Allow-Methods',
        'GET, POST, OPTIONS'
      )
      headers.set(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization'
      )
    }

    // 浏览器跨域预检
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers,
      })
    }

    const url = new URL(request.url)

    // 健康检查
    if (
      url.pathname === '/health' &&
      request.method === 'GET'
    ) {
      return jsonResponse(
        {
          success: true,
          message: 'Exam-Agent Worker 运行正常！',
          service: 'exam-agent-api',
        },
        200,
        headers
      )
    }

    // DeepSeek 聊天接口
    if (
      url.pathname === '/api/chat' &&
      request.method === 'POST'
    ) {
      const response = await handleChat(request, env)

      // 为接口响应添加 CORS 相关请求头
      const responseHeaders = new Headers(response.headers)

      headers.forEach((value, key) => {
        responseHeaders.set(key, value)
      })

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      })
    }

    // DeepSeek OCR 接口
    if (
      url.pathname === '/api/ocr' &&
      request.method === 'POST'
    ) {
      const response = await handleOcr(request, env)

      const responseHeaders = new Headers(response.headers)

      headers.forEach((value, key) => {
        responseHeaders.set(key, value)
      })

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      })
    }

        // AI 结构化整理笔记接口
    if (
      url.pathname === '/api/notes/structure' &&
      request.method === 'POST'
    ) {
      const response = await handleStructureNote(request, env)

      const responseHeaders = new Headers(response.headers)

      headers.forEach((value, key) => {
        responseHeaders.set(key, value)
      })

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      })
    }

    return jsonResponse(
      { success: false, message: '接口不存在' },
      404,
      headers
    )
  },
}
