import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'

interface MarkdownContentProps {
  content: string
}

/**
 * 将 OCR / AI 输出的公式统一转换为 remark-math 能识别的格式。
 * 不修改代码围栏中的内容，也不把正文中的 [x] 当作独立公式。
 */
function normalizeMathContent(content: string): string {
  let text = content.replace(/\r\n?/g, '\n')

  // 保护 Markdown 代码块，避免对代码中的反斜杠做转换。
  const codeBlocks: string[] = []
  text = text.replace(/```[\s\S]*?```/g, (block) => {
    const token = `@@MATH_CODE_BLOCK_${codeBlocks.length}@@`
    codeBlocks.push(block)
    return token
  })

  // 标准 LaTeX 定界符转换为 remark-math 使用的 $ / $$。
  text = text
    .replace(/\\\[([\s\S]*?)\\\]/g, (_match, formula: string) => `\n\n$$\n${formula}\n$$\n\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_match, formula: string) => `$${formula}$`)

  // 将独立一行或跨行的 [ ... ] 公式转换成块级数学公式。
  // 必须包含 LaTeX 命令或数学运算符；普通说明文字和正文 [x] 不会匹配。
  text = text.replace(
    /^\s*\[([\s\S]*?)\]\s*$/gm,
    (whole, formula: string) => {
      if (!/(?:\\[a-zA-Z]+|[=<>]|\\begin\{|\\end\{)/u.test(formula)) {
        return whole
      }
      return `\n\n$$\n${repairFormula(formula.trim())}\n$$\n\n`
    }
  )

  // 对已存在的 $$...$$ 数学块也执行 OCR 修复。
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_match, formula: string) => {
    return `$$\n${repairFormula(formula.trim())}\n$$`
  })

  // 恢复代码块。
  text = text.replace(/@@MATH_CODE_BLOCK_(\d+)@@/g, (_match, index: string) => {
    return codeBlocks[Number(index)] ?? ''
  })

  return text.replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 修复 OCR 生成的 array 环境：
 * - 公式有 & 分隔的两列，但 OCR 常错误识别成 { |l| }（仅一列）；
 * - 行分隔符 \\ 被 OCR 识别成单个反斜杠加空格。
 */
function repairFormula(formula: string): string {
  return formula.replace(
    /\\begin\{array\}[\s\S]*?\\end\{array\}/g,
    (environment: string) => {
      let repaired = environment

      // 只要 array 中有 &，就至少需要两列。当前 OCR 常见的 {|l|} 改为 {rl}。
      if (repaired.includes('&')) {
        repaired = repaired.replace(
          /\\begin\{array\}\s*\{[^}]*\}/,
          '\\begin{array}{rl}'
        )
      }

      // 仅修复 array 环境内部“单个反斜杠 + 空白”的行分隔符。
      repaired = repaired.replace(/(?<!\\)\\[ \t]+(?=\S)/g, '\\\\ ')

      return repaired
    }
  )
}

export default function MarkdownContent({ content }: MarkdownContentProps) {
  const normalizedContent = normalizeMathContent(content)

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
    >
      {normalizedContent}
    </ReactMarkdown>
  )
}
