import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BookOpen, Plus, Search, Pencil, Trash2, X, Link2, Unlink,
  Sparkles, FileText, ArrowRight, RefreshCw, Check, WandSparkles,
} from 'lucide-react'
import {
  createKnowledgePoint, getKnowledgeBySubject, searchKnowledge,
  updateKnowledgePoint, deleteKnowledgePoint,
} from '../database/knowledge'
import { getChapters } from '../database/chapters'
import { getNotesBySubject } from '../database/notes'
import {
  getNoteIdsByKnowledge, getRelationsForKnowledge, linkNoteToKnowledge,
  unlinkNoteFromKnowledge, linkKnowledgePoints, unlinkKnowledgePoints,
} from '../database/relations'
import { sendChatMessage } from '../api/workerClient'
import MarkdownContent from '../components/MarkdownContent'
import type {
  KnowledgePoint, StudyChapter, StudyNote, KnowledgeRelation,
  KnowledgeRelationType,
} from '../database/db'

const subjects = [
  '高等数学', '线性代数', '概率论与数理统计', '数据结构',
  '计算机组成原理', '计算机网络', '操作系统',
]

const relationLabels: Record<KnowledgeRelationType, string> = {
  prerequisite: '前置知识', next: '后续知识', similar: '相似知识',
  confusable: '易混淆', application: '综合应用',
}

interface SuggestedRelation {
  id: string
  type: KnowledgeRelationType
  reason: string
  selected: boolean
}

interface ExtractedKnowledge {
  title: string
  content: string
  tags: string[]
  chapterSuggestion: string
  chapterId: string
  sourceNoteIds: string[]
  selected: boolean
  duplicate: boolean
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

function KnowledgePage({ targetKnowledgePoint, onTargetHandled }: { targetKnowledgePoint: { id: string; subject: string } | null; onTargetHandled: () => void }) {
  const [subject, setSubject] = useState('高等数学')
  const [points, setPoints] = useState<KnowledgePoint[]>([])
  const [chapters, setChapters] = useState<StudyChapter[]>([])
  const [notes, setNotes] = useState<StudyNote[]>([])
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [tags, setTags] = useState('')
  const [chapterId, setChapterId] = useState('')

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [linkedNoteIds, setLinkedNoteIds] = useState<string[]>([])
  const [relations, setRelations] = useState<KnowledgeRelation[]>([])
  const [noteToLink, setNoteToLink] = useState('')
  const [pointToLink, setPointToLink] = useState('')
  const [relationType, setRelationType] = useState<KnowledgeRelationType>('prerequisite')
  const [relationNote, setRelationNote] = useState('')

  const [isRecommending, setIsRecommending] = useState(false)
  const [suggestions, setSuggestions] = useState<SuggestedRelation[]>([])
  const [recommendationMessage, setRecommendationMessage] = useState('')

  // 从已校对笔记中提取知识点
  const [showExtractPanel, setShowExtractPanel] = useState(false)
  const [selectedExtractNoteIds, setSelectedExtractNoteIds] = useState<string[]>([])
  const [isExtracting, setIsExtracting] = useState(false)
  const [extractedKnowledge, setExtractedKnowledge] = useState<ExtractedKnowledge[]>([])
  const [extractMessage, setExtractMessage] = useState('')
  const [isSavingExtracted, setIsSavingExtracted] = useState(false)
  const [bulkChapterId, setBulkChapterId] = useState('')

  const reviewedNotes = useMemo(
    () => notes.filter(note => note.status === 'reviewed' && note.correctedText.trim()),
    [notes],
  )

  const openExtractPanel = () => {
    setShowExtractPanel(true)
    setSelectedExtractNoteIds(reviewedNotes.slice(0, 3).map(note => note.id))
    setExtractedKnowledge([])
    setExtractMessage('')
    setError('')
  }

  const extractKnowledgeFromNotes = async () => {
    const chosenNotes = reviewedNotes.filter(note => selectedExtractNoteIds.includes(note.id))
    if (chosenNotes.length === 0) {
      setExtractMessage('请至少选择一份已经校对的笔记。')
      return
    }
    if (chosenNotes.length > 3) {
      setExtractMessage('一次最多选择 3 份笔记，请减少选择后重试。')
      return
    }

    setIsExtracting(true)
    setExtractedKnowledge([])
    setExtractMessage('正在分析笔记并提取知识点……')
    setError('')
    try {
      const notePayload = chosenNotes.map(note => ({
        id: note.id,
        title: note.title,
        content: note.correctedText.slice(0, 2600),
      }))

      const prompt = [
        '你是考研个人知识库整理助手。任务是从用户提供的已校对笔记中提取明确存在的独立知识点。',
        '只提取笔记实际包含的内容，不得补写笔记没有的定义、公式、结论或例子；不确定的内容不要猜。',
        '合并重复或高度重叠的知识点。不要把整篇笔记标题直接当作唯一知识点，除非它本身就是明确的知识点。',

        '【重要：知识点内容必须结构化】',
        '每个知识点的 content 必须使用 Markdown 分条分点组织，禁止将全部内容写成一整段连续文字。',
        '优先按照以下结构整理，但只填写原始笔记实际包含的信息：',
        '## 1. 核心定义：准确整理概念定义。',
        '## 2. 基本性质与定理：使用编号列表或项目符号分别列出。',
        '## 3. 公式与推导：单独列出公式，必要时解释符号含义。',
        '## 4. 关键理解：将笔记中的解释、条件和结论分点整理。',
        '## 5. 常见考法：只有原笔记明确涉及时才整理，不得自行编造。',
        '## 6. 易错点：只有原笔记明确涉及时才整理，不得自行补充。',
        '如果某一部分在原笔记中没有对应内容，直接省略该部分，不要写空内容。',
        '如果一个知识点包含多个性质、条件或步骤，必须使用 - 无序列表或 1. 2. 3. 有序列表拆分。',
        '每个列表项目只表达一个相对独立的信息，避免把多个知识点塞进同一个长段落。',
        '定义、定理、推论、公式和注意事项应尽量分开。',
        '保持原笔记的知识含义，不得为了让格式完整而擅自扩展内容。',

        '数学公式保留为标准 LaTeX，并使用 $...$ 或 $$...$$ 包裹。',
        '计算机专业术语保留准确中文名称和必要英文缩写。',
        '请只返回 JSON 数组，不要 Markdown 代码块、解释或额外文字。',
        'content 字段中的 Markdown 标题、列表和公式必须作为字符串内容返回，换行必须正确转义。',
        '每项格式：{"title":"知识点名称","content":"使用 Markdown 分点组织的完整知识点内容","tags":["标签"],"chapterSuggestion":"笔记中明确出现的章节名称；没有则空字符串","sourceNoteIds":["来源笔记ID"]}。',
        'sourceNoteIds 只能使用下方提供的笔记 ID。每个知识点最多关联 3 份来源笔记。',
        '最多提取 12 项；没有足够明确的知识点时返回 []。',
        `学科：${subject}`,
        `用户笔记：${JSON.stringify(notePayload)}`,
      ].join('\n\n')


      const reply = await sendChatMessage([{ role: 'user', content: prompt }], subject, [])
      const jsonText = reply.match(/\[[\s\S]*\]/)?.[0]
      if (!jsonText) throw new Error('AI 返回内容不是有效的 JSON 数组，请重试。')

      const parsed = JSON.parse(jsonText) as Array<{
        title?: unknown
        content?: unknown
        tags?: unknown
        chapterSuggestion?: unknown
        sourceNoteIds?: unknown
      }>
      const allowedNoteIds = new Set(chosenNotes.map(note => note.id))
      const existingTitles = new Set(points.map(point => point.title.trim().toLowerCase()))
      const valid: ExtractedKnowledge[] = parsed.slice(0, 12).flatMap(item => {
        if (typeof item.title !== 'string' || typeof item.content !== 'string') return []
        const cleanTitle = item.title.trim().slice(0, 120)
        const cleanContent = item.content.trim().slice(0, 5000)
        if (!cleanTitle || !cleanContent) return []
        const tags = Array.isArray(item.tags)
          ? item.tags.filter((tag): tag is string => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean).slice(0, 10)
          : []
        const sourceNoteIds = Array.isArray(item.sourceNoteIds)
          ? Array.from(new Set(item.sourceNoteIds.filter((id): id is string => typeof id === 'string' && allowedNoteIds.has(id)))).slice(0, 3)
          : []
        const duplicate = existingTitles.has(cleanTitle.toLowerCase())
        return [{
          title: cleanTitle,
          content: cleanContent,
          tags,
          chapterSuggestion: typeof item.chapterSuggestion === 'string' ? item.chapterSuggestion.trim().slice(0, 100) : '',
          chapterId: (() => {
            const suggestion = typeof item.chapterSuggestion === 'string' ? item.chapterSuggestion.trim() : ''
            return chapters.find(chapter => suggestion && (
              chapter.name.trim() === suggestion ||
              chapter.name.includes(suggestion) ||
              suggestion.includes(chapter.name)
            ))?.id ?? ''
          })(),
          sourceNoteIds: sourceNoteIds.length ? sourceNoteIds : chosenNotes.map(note => note.id),
          selected: !duplicate,
          duplicate,
        }]
      })

      setExtractedKnowledge(valid)
      setExtractMessage(valid.length
        ? `提取完成，共得到 ${valid.length} 项。请检查内容、重复提示和来源，再勾选需要入库的项目。`
        : '没有提取到足够明确的知识点。可以换一份笔记或检查笔记内容是否已校对。')
    } catch (err) {
      setExtractMessage('')
      setError(getErrorMessage(err, '提取知识点失败，请检查 Worker 连接后重试。'))
    } finally {
      setIsExtracting(false)
    }
  }

  const updateExtractedItem = (index: number, updates: Partial<ExtractedKnowledge>) => {
    setExtractedKnowledge(previous => previous.map((item, itemIndex) =>
      itemIndex === index ? { ...item, ...updates } : item
    ))
  }

  const applyBulkChapter = () => {
    const selectedCount = extractedKnowledge.filter(item => item.selected).length
    if (!selectedCount) {
      setExtractMessage('请先勾选需要批量归入章节的知识点。')
      return
    }
    setExtractedKnowledge(previous => previous.map(item =>
      item.selected ? { ...item, chapterId: bulkChapterId } : item
    ))
    setExtractMessage(`已为 ${selectedCount} 个勾选的知识点设置章节。`)
  }

  const saveExtractedKnowledge = async () => {
    const chosen = extractedKnowledge.filter(item => item.selected)
    if (!chosen.length) {
      setExtractMessage('请至少勾选一个知识点。')
      return
    }
    setIsSavingExtracted(true)
    setError('')
    let savedCount = 0
    let failedLinks = 0
    try {
      for (const item of chosen) {
        const created = await createKnowledgePoint({
          title: item.title.trim(),
          content: item.content.trim(),
          tags: item.tags,
          subject,
          chapterId: item.chapterId || undefined,
          sourceNoteIds: [],
        })
        savedCount += 1
        for (const noteId of item.sourceNoteIds) {
          try {
            await linkNoteToKnowledge(noteId, created.id)
          } catch {
            failedLinks += 1
          }
        }
      }
      setExtractedKnowledge([])
      setShowExtractPanel(false)
      setExtractMessage('')
      setNotice(`已新增 ${savedCount} 个知识点${failedLinks ? `，另有 ${failedLinks} 条笔记关联未能建立` : '，并已关联来源笔记'}。`)
      setKeyword('')
      await loadData()
    } catch (err) {
      setError(getErrorMessage(err, `已保存 ${savedCount} 项，后续保存失败。请刷新页面核对，避免重复入库。`))
    } finally {
      setIsSavingExtracted(false)
    }
  }

  const selectedPoint = useMemo(
    () => points.find(point => point.id === selectedId) ?? null,
    [points, selectedId],
  )

  const chapterMap = useMemo(() => new Map(chapters.map(item => [item.id, item.name])), [chapters])
  const pointMap = useMemo(() => new Map(points.map(item => [item.id, item])), [points])
  const linkedNotes = useMemo(
    () => notes.filter(note => linkedNoteIds.includes(note.id)),
    [notes, linkedNoteIds],
  )

  const loadData = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [nextPoints, nextChapters, nextNotes] = await Promise.all([
        getKnowledgeBySubject(subject), getChapters(subject), getNotesBySubject(subject),
      ])
      setPoints(nextPoints)
      setChapters(nextChapters)
      setNotes(nextNotes)
      setSelectedId(current => current && nextPoints.some(item => item.id === current) ? current : null)
    } catch (err) {
      setError(getErrorMessage(err, '读取知识库失败。'))
    } finally {
      setLoading(false)
    }
  }, [subject])

  useEffect(() => { void loadData() }, [loadData])



  const loadDetail = useCallback(async (point: KnowledgePoint) => {
    setSelectedId(point.id)
    setSuggestions([])
    setRecommendationMessage('')
    try {
      const [noteIds, related] = await Promise.all([
        getNoteIdsByKnowledge(point.id), getRelationsForKnowledge(point.id),
      ])
      setLinkedNoteIds(Array.from(new Set([...noteIds, ...(point.sourceNoteIds ?? [])])))
      setRelations(related)
    } catch (err) {
      setError(getErrorMessage(err, '读取关联信息失败。'))
    }
  }, [])

  useEffect(() => {
    if (!targetKnowledgePoint || loading) return
    const target = points.find(point => point.id === targetKnowledgePoint?.id)
    if (targetKnowledgePoint.subject !== subject) { setSubject(targetKnowledgePoint.subject); return }
    if (target) {
      void loadDetail(target)
      onTargetHandled()
    }
  }, [targetKnowledgePoint, loading, points, subject, loadDetail, onTargetHandled])

  const resetForm = () => {
    setShowForm(false); setEditingId(null); setTitle(''); setContent('');
    setTags(''); setChapterId('')
  }

  const beginCreate = () => {
    resetForm()
    setChapterId(chapters[0]?.id ?? '')
    setShowForm(true)
    setSelectedId(null)
  }

  const beginEdit = (point: KnowledgePoint) => {
    setEditingId(point.id); setTitle(point.title); setContent(point.content)
    setTags(point.tags.join('，')); setChapterId(point.chapterId ?? '')
    setShowForm(true)
  }

  const savePoint = async () => {
    if (!title.trim()) { setError('请填写知识点名称。'); return }
    setError(''); setNotice('')
    const fields = {
      title: title.trim(), content: content.trim(),
      tags: tags.split(/[,，]/).map(item => item.trim()).filter(Boolean),
      chapterId: chapterId || undefined,
    }
    try {
      if (editingId) {
        await updateKnowledgePoint(editingId, fields)
        setNotice('知识点已更新。')
      } else {
        await createKnowledgePoint({ ...fields, subject, sourceNoteIds: [] })
        setNotice('知识点已创建。')
      }
      resetForm(); setKeyword(''); await loadData()
    } catch (err) { setError(getErrorMessage(err, '保存知识点失败。')) }
  }

  const handleSearch = async () => {
    setLoading(true); setError('')
    try {
      const result = keyword.trim()
        ? await searchKnowledge(keyword)
        : await getKnowledgeBySubject(subject)
      setPoints(result.filter(point => point.subject === subject))
    } catch (err) { setError(getErrorMessage(err, '搜索失败。')) }
    finally { setLoading(false) }
  }

  const removePoint = async (point: KnowledgePoint) => {
    if (!window.confirm(`确定删除知识点「${point.title}」吗？其笔记关联和知识点关系也会一并清理。`)) return
    try {
      await deleteKnowledgePoint(point.id)
      setSelectedId(null); setNotice('知识点已删除。'); await loadData()
    } catch (err) { setError(getErrorMessage(err, '删除失败。')) }
  }

  const addNoteLink = async () => {
    if (!selectedPoint || !noteToLink) return
    try {
      await linkNoteToKnowledge(noteToLink, selectedPoint.id)
      setNoteToLink(''); await loadDetail(selectedPoint); await loadData()
      setNotice('笔记关联已添加。')
    } catch (err) { setError(getErrorMessage(err, '添加笔记关联失败。')) }
  }

  const removeNoteLink = async (noteId: string) => {
    if (!selectedPoint) return
    try {
      await unlinkNoteFromKnowledge(noteId, selectedPoint.id)
      await loadDetail(selectedPoint); await loadData()
      setNotice('笔记关联已移除。')
    } catch (err) { setError(getErrorMessage(err, '移除笔记关联失败。')) }
  }

  const addPointRelation = async () => {
    if (!selectedPoint || !pointToLink) return
    try {
      await linkKnowledgePoints({ sourceId: selectedPoint.id, targetId: pointToLink, type: relationType, note: relationNote })
      setPointToLink(''); setRelationNote('')
      await loadDetail(selectedPoint)
      setNotice('知识点关系已建立。')
    } catch (err) { setError(getErrorMessage(err, '建立知识点关系失败。')) }
  }

  const removePointRelation = async (relation: KnowledgeRelation) => {
    try {
      await unlinkKnowledgePoints(relation.sourceId, relation.targetId, relation.type)
      if (selectedPoint) await loadDetail(selectedPoint)
      setNotice('知识点关系已移除。')
    } catch (err) { setError(getErrorMessage(err, '移除关系失败。')) }
  }

  // 先在浏览器本地筛选最多 15 个候选，再将少量候选交给 AI 判断。
  const recommendRelations = async () => {
    if (!selectedPoint) return
    setIsRecommending(true); setSuggestions([]); setRecommendationMessage('正在本地筛选相关知识点……')
    setError('')
    try {
      const sourceText = `${selectedPoint.title} ${selectedPoint.tags.join(' ')} ${selectedPoint.content.slice(0, 500)}`.toLowerCase()
      const terms = sourceText.match(/[\u4e00-\u9fa5]{2,}|[a-z0-9_+-]{2,}/g) ?? []
      const uniqueTerms = Array.from(new Set(terms))
      const candidates = points.filter(point => point.id !== selectedPoint.id).map(point => {
        const targetText = `${point.title} ${point.content.slice(0, 700)} ${point.tags.join(' ')}`.toLowerCase()
        const score = uniqueTerms.reduce((sum, term) => sum + (targetText.includes(term) ? Math.min(term.length, 5) : 0), 0)
        return { point, score }
      }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 15)

      if (candidates.length === 0) {
        setRecommendationMessage('本地没有找到足够相关的候选知识点。可以先补充知识点标题、内容或标签。')
        return
      }

      setRecommendationMessage(`已筛选 ${candidates.length} 个候选，正在请 AI 分析……`)
      const prompt = [
        '你是考研知识库关系整理助手。请只根据下面提供的知识点判断关联，不要创造候选项。',
        '为当前知识点从候选中选择最多 5 个真正相关的知识点。关系类型只能是 prerequisite、next、similar、confusable、application。',
        '请只返回 JSON 数组，不要 Markdown 代码块。每项格式：{"id":"候选ID","type":"关系类型","reason":"简短理由"}。没有合适项返回 []。',
        `当前知识点：${JSON.stringify({ id: selectedPoint.id, title: selectedPoint.title, content: selectedPoint.content.slice(0, 800), tags: selectedPoint.tags })}`,
        `候选知识点：${JSON.stringify(candidates.map(({ point }) => ({ id: point.id, title: point.title, content: point.content.slice(0, 250), tags: point.tags })))}`,
      ].join('\n\n')
      const reply = await sendChatMessage([{ role: 'user', content: prompt }], subject, [])
      const jsonText = reply.match(/\[[\s\S]*\]/)?.[0]
      if (!jsonText) throw new Error('AI 返回格式无法识别，请重试。')
      const parsed = JSON.parse(jsonText) as Array<{ id: string; type: KnowledgeRelationType; reason: string }>
      const allowed = new Set(candidates.map(item => item.point.id))
      const validTypes = new Set<KnowledgeRelationType>(['prerequisite', 'next', 'similar', 'confusable', 'application'])
      const valid = parsed.filter(item => allowed.has(item.id) && validTypes.has(item.type)).slice(0, 5)
      setSuggestions(valid.map(item => ({ ...item, selected: true })))
      setRecommendationMessage(valid.length ? '请检查以下建议，勾选你认可的关系后再确认添加。' : 'AI 没有找到值得推荐的关联。')
    } catch (err) {
      setRecommendationMessage('')
      setError(getErrorMessage(err, 'AI 关联推荐失败。'))
    } finally { setIsRecommending(false) }
  }

  const applySuggestions = async () => {
    if (!selectedPoint) return
    const chosen = suggestions.filter(item => item.selected)
    if (!chosen.length) { setError('请至少选择一条推荐关系。'); return }
    try {
      for (const item of chosen) {
        await linkKnowledgePoints({ sourceId: selectedPoint.id, targetId: item.id, type: item.type, note: `AI 推荐：${item.reason}` })
      }
      setSuggestions([]); setRecommendationMessage('已按你的确认添加关联。')
      await loadDetail(selectedPoint)
    } catch (err) { setError(getErrorMessage(err, '应用推荐关系失败。')) }
  }

  return (
    <section className="knowledge-manager">
      <header className="knowledge-manager-header">
        <div>
          <div className="knowledge-eyebrow"><BookOpen size={15} /> 个人知识体系</div>
          <h1>知识点清单</h1>
          <p>将知识点放入自己的章节，并连接相关笔记与知识点。</p>
        </div>
        <div className="knowledge-header-actions">
          <button className="knowledge-secondary" onClick={openExtractPanel}><WandSparkles size={16} /> 从笔记提取</button>
          <button className="knowledge-primary" onClick={beginCreate}><Plus size={16} /> 新增知识点</button>
        </div>
      </header>

      <div className="knowledge-subject-tabs">
        {subjects.map(item => <button key={item} className={subject === item ? 'active' : ''} onClick={() => { setSubject(item); setKeyword(''); setSelectedId(null); resetForm(); setNotice(''); setError('') }}>{item}</button>)}
      </div>

      {notice && <div className="knowledge-notice">{notice}</div>}

      {showExtractPanel && (
        <div className="knowledge-extract-backdrop">
          <section className="knowledge-extract-panel" role="dialog" aria-modal="true" aria-labelledby="knowledge-extract-title">
            <div className="knowledge-section-title">
              <h2 id="knowledge-extract-title"><WandSparkles size={17} /> 从个人笔记提取知识点</h2>
              <button className="knowledge-icon-button" onClick={() => setShowExtractPanel(false)} title="关闭"><X size={17} /></button>
            </div>
            <p className="knowledge-muted">
              仅使用已经人工校对的笔记。一次最多选择 3 份；AI 只负责提取和整理，不会自动入库。
            </p>
            <div className="knowledge-extract-note-list">
              {reviewedNotes.length === 0 ? (
                <p className="knowledge-muted">当前学科没有已校对且有正文的笔记。请先到笔记库完成 OCR 校对并保存。</p>
              ) : reviewedNotes.map(note => (
                <label key={note.id}>
                  <input
                    type="checkbox"
                    checked={selectedExtractNoteIds.includes(note.id)}
                    disabled={!selectedExtractNoteIds.includes(note.id) && selectedExtractNoteIds.length >= 3}
                    onChange={event => setSelectedExtractNoteIds(previous =>
                      event.target.checked
                        ? [...previous, note.id]
                        : previous.filter(id => id !== note.id)
                    )}
                  />
                  <span><strong>{note.title}</strong><small>{note.correctedText.length.toLocaleString()} 字 · {note.status === 'reviewed' ? '已校对' : '待校对'}</small></span>
                </label>
              ))}
            </div>
            <div className="knowledge-form-actions">
              <button className="knowledge-secondary" onClick={() => setShowExtractPanel(false)}>取消</button>
              <button className="knowledge-primary" disabled={isExtracting || selectedExtractNoteIds.length === 0} onClick={() => void extractKnowledgeFromNotes()}>
                <Sparkles size={15} /> {isExtracting ? '正在提取……' : '开始提取'}
              </button>
            </div>
            {extractMessage && <p className="knowledge-recommendation-message">{extractMessage}</p>}
            {extractedKnowledge.length > 0 && (
              <div className="knowledge-extract-results">
                <div className="knowledge-section-title">
                  <h3>提取结果审核</h3>
                  <span>{extractedKnowledge.filter(item => item.selected).length} / {extractedKnowledge.length} 项已勾选</span>
                </div>
                <div className="knowledge-extract-bulk-chapter">
                  <label>批量归入章节
                    <select value={bulkChapterId} onChange={event => setBulkChapterId(event.target.value)}>
                      <option value="">未归入章节</option>
                      {chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
                    </select>
                  </label>
                  <button className="knowledge-secondary" type="button" onClick={applyBulkChapter} disabled={!extractedKnowledge.some(item => item.selected)}>
                    应用到已勾选项
                  </button>
                  <span>只会修改当前勾选的知识点；也可以在每项中单独设置章节。</span>
                </div>
                {extractedKnowledge.map((item, index) => (
                  <article className="knowledge-extract-item" key={`${item.title}-${index}`}>
                    <label className="knowledge-extract-select">
                      <input type="checkbox" checked={item.selected} onChange={event => updateExtractedItem(index, { selected: event.target.checked })} />
                      <strong>知识点 {index + 1}</strong>
                      {item.duplicate && <em>标题与现有知识点重复，请核对</em>}
                    </label>
                    <label>名称<input value={item.title} onChange={event => updateExtractedItem(index, { title: event.target.value, duplicate: points.some(point => point.title.trim().toLowerCase() === event.target.value.trim().toLowerCase()) })} /></label>
                    <label>内容<textarea rows={5} value={item.content} onChange={event => updateExtractedItem(index, { content: event.target.value })} /></label>
                    <label>标签<input value={item.tags.join('，')} onChange={event => updateExtractedItem(index, { tags: event.target.value.split(/[,，]/).map(tag => tag.trim()).filter(Boolean) })} /></label>
                    <label>所属章节
                      <select value={item.chapterId} onChange={event => updateExtractedItem(index, { chapterId: event.target.value })}>
                        <option value="">未归入章节</option>
                        {chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
                      </select>
                    </label>
                    <div className="knowledge-extract-meta">
                      <span>章节建议：{item.chapterSuggestion || '无'}</span>
                      <span>来源：{item.sourceNoteIds.map(id => notes.find(note => note.id === id)?.title ?? '笔记').join('、')}</span>
                    </div>
                  </article>
                ))}
                <div className="knowledge-form-actions">
                  <button className="knowledge-secondary" onClick={() => setExtractedKnowledge([])}>清空结果</button>
                  <button className="knowledge-primary" disabled={isSavingExtracted || !extractedKnowledge.some(item => item.selected && item.title.trim() && item.content.trim())} onClick={() => void saveExtractedKnowledge()}>
                    <Check size={15} /> {isSavingExtracted ? '正在保存……' : '确认入库并关联笔记'}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {error && <div className="knowledge-error">{error}</div>}

      {showForm && (
        <div className="knowledge-form-backdrop">
          <section className="knowledge-form-panel" role="dialog" aria-modal="true" aria-labelledby="knowledge-form-title">
            <div className="knowledge-section-title"><h2 id="knowledge-form-title">{editingId ? '编辑知识点' : '新增知识点'}</h2><button className="knowledge-icon-button" onClick={resetForm} title="关闭"><X size={17} /></button></div>
            <label>知识点名称<input value={title} onChange={event => setTitle(event.target.value)} placeholder="例如：函数极限的定义" /></label>
            <label>所属章节<select value={chapterId} onChange={event => setChapterId(event.target.value)}><option value="">暂不归入章节</option>{chapters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>知识点内容<textarea rows={6} value={content} onChange={event => setContent(event.target.value)} placeholder="记录定义、定理、公式、理解和注意事项……" /></label>
            <label>标签<input value={tags} onChange={event => setTags(event.target.value)} placeholder="多个标签用逗号分隔" /></label>
            <div className="knowledge-form-actions"><button className="knowledge-secondary" onClick={resetForm}>取消</button><button className="knowledge-primary" onClick={() => void savePoint()}>保存知识点</button></div>
          </section>
        </div>
      )}

      <div className="knowledge-search-row">
        <div className="knowledge-search-input"><Search size={17} /><input value={keyword} onChange={event => setKeyword(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void handleSearch() }} placeholder="搜索知识点名称、内容或标签" /></div>
        <button className="knowledge-secondary" onClick={() => void handleSearch()}>搜索</button>
        <button className="knowledge-secondary" onClick={() => { setKeyword(''); void loadData() }}><RefreshCw size={15} /> 重置</button>
      </div>

      <div className="knowledge-workspace">
        <div className="knowledge-list-panel">
          <div className="knowledge-list-heading"><strong>{subject}</strong><span>{points.length} 个知识点</span></div>
          {loading ? <div className="knowledge-empty">正在读取知识点……</div> : points.length === 0 ? <div className="knowledge-empty">这个学科暂时还没有知识点，点击「新增知识点」开始整理。</div> : points.map(point => (
            <button key={point.id} className={`knowledge-list-item ${selectedId === point.id ? 'selected' : ''}`} onClick={() => void loadDetail(point)}>
              <strong>{point.title}</strong>
              <span>{point.chapterId ? chapterMap.get(point.chapterId) ?? '章节未找到' : '未归入章节'}</span>
              <small>{point.tags.slice(0, 3).join(' · ') || '暂无标签'}</small>
            </button>
          ))}
        </div>

        <div className="knowledge-detail-panel">
          {!selectedPoint ? <div className="knowledge-empty knowledge-detail-empty"><BookOpen size={28} /><strong>选择一个知识点</strong><span>查看详情，并管理它与笔记、其他知识点的关联。</span></div> : <>
            <div className="knowledge-detail-heading"><div><span className="knowledge-detail-kicker">知识点详情</span><h2>{selectedPoint.title}</h2><p>{selectedPoint.chapterId ? chapterMap.get(selectedPoint.chapterId) ?? '章节未找到' : '未归入章节'} · {selectedPoint.subject}</p></div><div className="knowledge-detail-actions"><button className="knowledge-icon-button" title="编辑" onClick={() => beginEdit(selectedPoint)}><Pencil size={16} /></button><button className="knowledge-icon-button danger" title="删除" onClick={() => void removePoint(selectedPoint)}><Trash2 size={16} /></button></div></div>
            <div className="knowledge-detail-content">
              {selectedPoint.content
                ? <MarkdownContent content={selectedPoint.content} />
                : '暂未填写知识点内容。'}
            </div>
            <div className="knowledge-tags">{selectedPoint.tags.map(tag => <span key={tag}>{tag}</span>)}</div>

            <section className="knowledge-relation-section">
              <div className="knowledge-section-title"><h3><FileText size={16} /> 关联笔记</h3><span>{linkedNotes.length} 份</span></div>
              <div className="knowledge-inline-add"><select value={noteToLink} onChange={event => setNoteToLink(event.target.value)}><option value="">选择本学科笔记</option>{notes.filter(note => !linkedNoteIds.includes(note.id)).map(note => <option key={note.id} value={note.id}>{note.title}</option>)}</select><button className="knowledge-secondary" disabled={!noteToLink} onClick={() => void addNoteLink()}><Link2 size={14} /> 添加</button></div>
              {linkedNotes.length === 0 ? <p className="knowledge-muted">暂未关联笔记。</p> : <div className="knowledge-linked-list">{linkedNotes.map(note => <div key={note.id}><span><FileText size={14} /> {note.title}</span><button title="移除关联" onClick={() => void removeNoteLink(note.id)}><Unlink size={14} /></button></div>)}</div>}
            </section>

            <section className="knowledge-relation-section">
              <div className="knowledge-section-title"><h3><Link2 size={16} /> 知识点关联</h3><span>{relations.length} 条</span></div>
              <div className="knowledge-relation-form"><select value={pointToLink} onChange={event => setPointToLink(event.target.value)}><option value="">选择关联知识点</option>{points.filter(point => point.id !== selectedPoint.id).map(point => <option key={point.id} value={point.id}>{point.title}</option>)}</select><select value={relationType} onChange={event => setRelationType(event.target.value as KnowledgeRelationType)}>{Object.entries(relationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><input value={relationNote} onChange={event => setRelationNote(event.target.value)} placeholder="关系备注（可选）" /><button className="knowledge-secondary" disabled={!pointToLink} onClick={() => void addPointRelation()}>建立关联</button></div>
              {relations.length === 0 ? <p className="knowledge-muted">暂未建立知识点关系。</p> : <div className="knowledge-linked-list">{relations.map(relation => { const outgoing = relation.sourceId === selectedPoint.id; const otherId = outgoing ? relation.targetId : relation.sourceId; const other = pointMap.get(otherId); return <div key={relation.id}><span><ArrowRight size={14} /> {outgoing ? '指向' : '来自'}：{other?.title ?? '知识点已不存在'} <em>{relationLabels[relation.type]}</em>{relation.note && <small>{relation.note}</small>}</span><button title="移除关系" onClick={() => void removePointRelation(relation)}><Unlink size={14} /></button></div> })}</div>}
            </section>

            <section className="knowledge-relation-section knowledge-ai-section">
              <div className="knowledge-section-title"><h3><Sparkles size={16} /> AI 关联推荐</h3><span>按需调用</span></div>
              <p className="knowledge-muted">先在本地筛选最多 15 个候选知识点，再由 AI 分析。推荐不会自动保存。</p>
              <button className="knowledge-secondary" disabled={isRecommending || points.length < 2} onClick={() => void recommendRelations()}><Sparkles size={15} /> {isRecommending ? '正在分析……' : '分析相关知识点'}</button>
              {recommendationMessage && <p className="knowledge-recommendation-message">{recommendationMessage}</p>}
              {suggestions.length > 0 && <><div className="knowledge-suggestions">{suggestions.map(item => <label key={`${item.id}-${item.type}`}><input type="checkbox" checked={item.selected} onChange={event => setSuggestions(previous => previous.map(old => old.id === item.id ? { ...old, selected: event.target.checked } : old))} /><span><strong>{pointMap.get(item.id)?.title ?? '未知知识点'}</strong><em>{relationLabels[item.type]}</em><small>{item.reason}</small></span></label>)}</div><button className="knowledge-primary" onClick={() => void applySuggestions()}>确认添加所选关联</button></>}
            </section>
          </>}
        </div>
      </div>
    </section>
  )
}

export default KnowledgePage
