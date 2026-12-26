export function cleanOcrText(rawText: string): string {
  if (!rawText) return ''

  let text = rawText

  // 统一换行符
  text = text.replace(/\r\n?/g, '\n')

  // 同时识别半角和全角竖线
  // 例如 <|ref|>、<｜ref｜>、<|box|>、<｜box｜>
  text = text.replace(
    /<[\|｜]\/?[a-z_]+[\|｜]>/gi,
    ''
  )

  // 清除 OCR 坐标数组
  text = text.replace(
    /\[\[\s*\d{1,6}\s*,\s*\d{1,6}\s*,\s*\d{1,6}\s*,\s*\d{1,6}\s*\]\]/g,
    ''
  )

  // 清理每行多余空格
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')

  // 最多保留一个连续空行
  text = text.replace(/\n{3,}/g, '\n\n')

  return text.trim()
}