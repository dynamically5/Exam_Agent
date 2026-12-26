import { getNotes } from '../database/notes'
import type { StudyNote } from '../database/db'

export interface RetrievedNote {
    title: string
    subject: string
    content: string
    score: number
}

// 提取中文词组、英文单词和数字
function extractKeywords(text: string): string[] {
    const normalized = text.toLowerCase()
    const keywords = new Set<string>()

    // 英文单词、数字和专业缩写
    const latinWords = normalized.match(/[a-z0-9_+-]{2,}/g) ?? []

    latinWords.forEach((word) => keywords.add(word))

    // 中文连续词组，进一步拆成相邻双字词
    const chineseGroups = normalized.match(/[\u4e00-\u9fa5]{2,}/g) ?? []

    for (const group of chineseGroups) {
        keywords.add(group)

        for (let i = 0; i < group.length - 1; i++) {
            keywords.add(group.slice(i, i + 2))
        }
    }

    return [...keywords]
}

// 避免随机哈希或内部 ID 被当作笔记标题
function getDisplayTitle(title: string, subject: string): string {
    const normalized = title.trim()

    const looksLikeId =
        /^[a-f0-9]{24,64}$/i.test(normalized) ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(normalized)

    if (!normalized || looksLikeId) {
        return `${subject}未命名笔记`
    }

    return normalized
}

// 计算一条笔记与问题的相关度
function calculateScore(
    query: string,
    keywords: string[],
    note: StudyNote
): number {
    const title = note.title.toLowerCase()
    const content = note.correctedText.toLowerCase()
    const fullText = `${title}\n${content}`

    let score = 0

    // 标题匹配权重更高
    for (const keyword of keywords) {
        if (title.includes(keyword)) {
            score += keyword.length >= 3 ? 5 : 3
        }

        if (content.includes(keyword)) {
            score += keyword.length >= 3 ? 2 : 1
        }
    }

    // 完整问题直接出现在笔记中时提高优先级
    const normalizedQuery = query.trim().toLowerCase()

    if (
        normalizedQuery.length >= 2 &&
        fullText.includes(normalizedQuery)
    ) {
        score += 10
    }

    return score
}

// 检索个人笔记
export async function retrieveRelevantNotes(
    query: string,
    subject: string,
    limit = 5,
    allowedChapterIds?: string[],
): Promise<RetrievedNote[]> {
    const normalizedQuery = query.trim()

    if (!normalizedQuery) {
        return []
    }

    const allNotes = await getNotes()

    const keywords = extractKeywords(normalizedQuery)

    if (keywords.length === 0) {
        return []
    }

    const candidates = allNotes
        .filter((note) => {
            const matchesSubject = subject === '自动识别' || note.subject === subject
            const matchesChapter = !allowedChapterIds || (
                note.chapterId != null && allowedChapterIds.includes(note.chapterId)
            )
            return matchesSubject && matchesChapter
        })
        .map((note) => ({
            note,
            score: calculateScore(
                normalizedQuery,
                keywords,
                note
            ),
        }))
        .filter((item) => item.score >= 3 && item.note.correctedText.trim().length > 0)
        .sort((a, b) => b.score - a.score)

    const results: RetrievedNote[] = []
    let totalCharacters = 0

    for (const item of candidates) {
        if (results.length >= limit) break

        const remaining = 6500 - totalCharacters

        if (remaining <= 0) break

        const content = item.note.correctedText
            .slice(0, Math.min(1800, remaining))

        results.push({
            title: getDisplayTitle(item.note.title, item.note.subject),
            subject: item.note.subject,
            content,
            score: item.score,
        })

        totalCharacters += content.length
    }

    return results
}