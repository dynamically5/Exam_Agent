import { getKnowledgePoints } from '../database/knowledge'
import { getChapters } from '../database/chapters'
import type { KnowledgePoint, StudyChapter } from '../database/db'

export interface RetrievedKnowledgePoint {
  title: string
  subject: string
  chapterPath: string
  chapterHierarchy: Array<{ level: number; chapterId: string; name: string; parentId: string | null }>
  content: string
  tags: string[]
  score: number
}

function extractKeywords(text: string): string[] {
  const normalized = text.toLowerCase()
  const words = new Set<string>()
  for (const word of normalized.match(/[a-z0-9_+-]{2,}/g) ?? []) words.add(word)
  for (const group of normalized.match(/[\u4e00-\u9fa5]{2,}/g) ?? []) {
    words.add(group)
    for (let i = 0; i < group.length - 1; i++) words.add(group.slice(i, i + 2))
  }
  return [...words]
}

function buildChapterHierarchy(
  chapterId: string | undefined,
  chapterMap: Map<string, StudyChapter>
): Array<{ level: number; chapterId: string; name: string; parentId: string | null }> {
  if (!chapterId) return []
  const chain: StudyChapter[] = []
  const visited = new Set<string>()
  let current = chapterMap.get(chapterId)

  // 只沿章节管理中的 parentId 向上追溯，防止按名称猜测父子关系。
  while (current && !visited.has(current.id) && chain.length < 12) {
    visited.add(current.id)
    chain.unshift(current)
    current = current.parentId ? chapterMap.get(current.parentId) : undefined
  }

  return chain.map((chapter, index) => ({
    level: index + 1,
    chapterId: chapter.id,
    name: chapter.name,
    parentId: chapter.parentId,
  }))
}

function scorePoint(query: string, keywords: string[], point: KnowledgePoint): number {
  const title = point.title.toLowerCase()
  const content = point.content.toLowerCase()
  const tags = (point.tags ?? []).join(' ').toLowerCase()
  let score = 0
  for (const keyword of keywords) {
    if (keyword.length >= 2 && title.includes(keyword)) score += keyword.length >= 3 ? 8 : 5
    if (keyword.length >= 2 && tags.includes(keyword)) score += keyword.length >= 3 ? 6 : 3
    if (keyword.length >= 2 && content.includes(keyword)) score += keyword.length >= 3 ? 3 : 1
  }
  if (query.trim().length >= 2 && title.includes(query.trim().toLowerCase())) score += 16
  return score
}

const broadRequestPattern =
  /知识库|知识点清单|知识点库|根据.{0,8}知识点|按照.{0,8}知识点|生成.{0,8}(练习|习题|试题)|出.{0,6}(练习|习题|题)|总结.{0,8}(全部|所有|本章|本节)?知识点|梳理.{0,8}知识点/

function toRetrievedPoint(
  point: KnowledgePoint,
  score: number,
  chapterMap: Map<string, StudyChapter>
): RetrievedKnowledgePoint {
  const chapterHierarchy = buildChapterHierarchy(point.chapterId, chapterMap)
  return {
    title: point.title,
    subject: point.subject,
    chapterPath: chapterHierarchy.length
      ? chapterHierarchy.map(item => item.name).join(' / ')
      : '未归属章节',
    chapterHierarchy,
    // 允许较完整正文进入模型；Worker 仍会限制整体上下文大小。
    content: String(point.content ?? '').slice(0, 2500),
    tags: (point.tags ?? []).slice(0, 12),
    score,
  }
}

/**
 * 检索知识点清单：
 * - 明确知识点/知识库的宽泛请求：回退为当前学科下有正文的知识点集合，不因关键词不匹配而误判为空。
 * - 具体问题：按标题、标签、正文评分。
 * - 指定章节：按章节管理真实 parentId 关系，把该章节及所有后代章节纳入范围。
 */
export async function retrieveRelevantKnowledgePoints(
  query: string,
  subject: string,
  limit = 12,
): Promise<RetrievedKnowledgePoint[]> {
  const normalized = query.trim()
  if (!normalized) return []

  const [allPoints, allChapters] = await Promise.all([
    getKnowledgePoints(),
    getChapters(subject === '自动识别' ? undefined : subject),
  ])

  const subjectPoints = allPoints.filter(point =>
    subject === '自动识别' || point.subject === subject
  )
  if (!subjectPoints.length) return []

  const chapterMap = new Map(allChapters.map(chapter => [chapter.id, chapter]))
  const children = new Map<string, StudyChapter[]>()
  for (const chapter of allChapters) {
    const key = chapter.parentId ?? ''
    const list = children.get(key) ?? []
    list.push(chapter)
    children.set(key, list)
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
  }

  // 章节名明确出现时，精确限定该章节及其后代；不按平铺名称猜父子关系。
  const matchedChapter = allChapters
    .filter(chapter => chapter.name.trim().length >= 2 && normalized.includes(chapter.name.trim()))
    .sort((a, b) => b.name.length - a.name.length)[0]

  let scopedPoints = subjectPoints
  if (matchedChapter) {
    const descendantIds = new Set<string>([matchedChapter.id])
    const queue = [matchedChapter.id]
    while (queue.length) {
      const parentId = queue.shift()!
      for (const child of children.get(parentId) ?? []) {
        if (!descendantIds.has(child.id)) {
          descendantIds.add(child.id)
          queue.push(child.id)
        }
      }
    }
    scopedPoints = subjectPoints.filter(point =>
      Boolean(point.chapterId && descendantIds.has(point.chapterId))
    )
  }

  const withContent = scopedPoints.filter(point =>
    typeof point.content === 'string' && point.content.trim().length > 0
  )
  if (!withContent.length) return []

  const keywords = extractKeywords(normalized)
  const broadRequest = broadRequestPattern.test(normalized) || keywords.length === 0

  if (broadRequest) {
    // 宽泛知识库请求不要求知识点正文必须出现“知识库/出题”等指令词。
    // 先按章节顺序组织，保证不同章节都有机会进入上下文，再按更新时间稳定排序。
    const ordered = [...withContent].sort((a, b) => {
      const aPath = buildChapterHierarchy(a.chapterId, chapterMap)
      const bPath = buildChapterHierarchy(b.chapterId, chapterMap)
      const pathCompare = aPath.map(item => item.name).join('/').localeCompare(
        bPath.map(item => item.name).join('/'), 'zh-CN'
      )
      return pathCompare || b.updatedAt - a.updatedAt
    })
    return ordered.slice(0, Math.max(1, Math.min(limit, 20)))
      .map(point => toRetrievedPoint(point, 1, chapterMap))
  }

  const ranked = withContent
    .map(point => ({ point, score: scorePoint(normalized, keywords, point) }))
    .sort((a, b) => b.score - a.score || b.point.updatedAt - a.point.updatedAt)

  const matched = ranked.filter(item => item.score > 0)
  // 对具体提问仍保留关键词相关性；若确实没有词面命中，回退到当前学科最近维护的知识点，
  // 让模型有真实正文可读，而不是把“检索失败”误报成“知识库为空”。
  const selected = (matched.length ? matched : ranked).slice(0, Math.max(1, Math.min(limit, 20)))
  return selected.map(({ point, score }) => toRetrievedPoint(point, score, chapterMap))
}
