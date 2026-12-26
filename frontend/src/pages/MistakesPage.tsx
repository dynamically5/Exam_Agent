import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Search, Trash2, ChevronDown, ChevronUp, ChevronRight, Folder, BookOpen, Pencil, X, Save } from 'lucide-react'
import MarkdownContent from '../features/chat/MarkdownContent'
import { getWrongQuestions, deleteWrongQuestion, updateWrongQuestion, createWrongQuestion, savePracticeRecord, getPracticeRecords } from '../database/wrongQuestions'
import { sendChatMessage } from '../api/workerClient'
import { recognizeNoteImage } from '../api/ocrClient'
import { getChapters } from '../database/chapters'
import { getKnowledgePoints } from '../database/knowledge'
import type { KnowledgePoint } from '../database/db'
import type { WrongQuestion, StudyChapter, PracticeRecord } from '../database/db'


type FilterOption = { value: string; label: string }

interface ChapterTreeNode extends StudyChapter {
  children: ChapterTreeNode[]
}

function buildChapterTree(chapters: StudyChapter[]): ChapterTreeNode[] {
  const nodes = new Map(chapters.map(chapter => [chapter.id, { ...chapter, children: [] as ChapterTreeNode[] }]))
  const roots: ChapterTreeNode[] = []
  for (const chapter of chapters) {
    const node = nodes.get(chapter.id)!
    const parent = chapter.parentId ? nodes.get(chapter.parentId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const sort = (items: ChapterTreeNode[]) => {
    items.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    items.forEach(item => sort(item.children))
  }
  sort(roots)
  return roots
}

function MistakeFilterSelect({ value, options, open, onToggle, onChange }: {
  value: string
  options: FilterOption[]
  open: boolean
  onToggle: () => void
  onChange: (value: string) => void
}) {
  const selected = options.find(option => option.value === value)
  return <div className="question-custom-select">
    <button type="button" className={`question-select-trigger${open ? ' is-open' : ''}`}
      aria-haspopup="listbox" aria-expanded={open} onClick={onToggle}>
      <span>{selected?.label ?? '请选择'}</span><ChevronDown size={17} />
    </button>
    {open && <div className="question-select-menu" role="listbox">
      {options.map(option => <button type="button" role="option"
        aria-selected={option.value === value}
        className={`question-select-option${option.value === value ? ' selected' : ''}`}
        key={option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}
    </div>}
  </div>
}

function MistakeChapterSelect({ chapters, value, open, onToggle, onChange }: {
  chapters: StudyChapter[]
  value: string
  open: boolean
  onToggle: () => void
  onChange: (value: string) => void
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const tree = useMemo(() => buildChapterTree(chapters), [chapters])
  const selected = chapters.find(chapter => chapter.id === value)
  const renderNodes = (nodes: ChapterTreeNode[], depth = 0): ReactNode =>
    nodes.map(node => <div key={node.id}>
      <div className="note-chapter-tree-row" style={{ paddingLeft: 8 + depth * 19 }}>
        <button type="button" className="note-chapter-tree-toggle" disabled={!node.children.length}
          onClick={() => setExpanded(current => {
            const next = new Set(current)
            if (next.has(node.id)) next.delete(node.id); else next.add(node.id)
            return next
          })}>
          {node.children.length ? (expanded.has(node.id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span className="note-chapter-tree-spacer" />}
        </button>
        <button type="button" role="option" aria-selected={value === node.id}
          className={`note-chapter-tree-option ${value === node.id ? 'selected' : ''}`}
          onClick={() => onChange(node.id)}>
          <Folder size={14} /><span>{node.name}</span>
        </button>
      </div>
      {node.children.length > 0 && expanded.has(node.id) && renderNodes(node.children, depth + 1)}
    </div>)
  return <div className="question-custom-select note-custom-select note-chapter-tree-select">
    <button type="button" className={`question-select-trigger${open ? ' is-open' : ''}`}
      aria-haspopup="tree" aria-expanded={open} onClick={onToggle}>
      <span>{selected?.name ?? '全部章节'}</span><ChevronDown size={17} />
    </button>
    {open && <div className="question-select-menu note-chapter-tree-menu" role="tree">
      <button type="button" className={`question-select-option${!value ? ' selected' : ''}`}
        onClick={() => onChange('')}>全部章节</button>
      {renderNodes(tree)}
    </div>}
  </div>
}

const SUBJECTS = ['全部学科', '高等数学', '线性代数', '概率论与数理统计', '数据结构', '计算机组成原理', '计算机网络', '操作系统']

type MistakesViewSnapshot = {
  activeTab: 'manage' | 'random' | 'daily' | 'stats' | 'weakness'
  subject: string
  query: string
  relatedQuestionIds: string[] | null
  relatedFilterTitle: string
  chapterFilter: string
  expandedId: string | null
}

export default function MistakesPage({
  onNavigateToKnowledge,
  onRegisterBackHandler,
}: {
  onNavigateToKnowledge: (point: { id: string; subject: string }) => void
  onRegisterBackHandler: (handler: (() => boolean) | null) => void
}) {
  const [internalHistory, setInternalHistory] = useState<MistakesViewSnapshot[]>(() => {
    // 刷新后恢复错题本内部的返回现场
    try {
      const saved = sessionStorage.getItem('exam-agent-mistakes-internal-history')
      if (!saved) return []
      const parsed: unknown = JSON.parse(saved)
      if (!Array.isArray(parsed)) return []
      return parsed.filter((item): item is MistakesViewSnapshot =>
        !!item &&
        typeof item === 'object' &&
        ['manage', 'random', 'daily', 'stats', 'weakness'].includes((item as MistakesViewSnapshot).activeTab) &&
        typeof (item as MistakesViewSnapshot).subject === 'string' &&
        typeof (item as MistakesViewSnapshot).query === 'string'
      )
    } catch {
      return []
    }
  })
  const [activeTab, setActiveTab] = useState<'manage' | 'random' | 'daily' | 'stats' | 'weakness'>(() => {
    // 关键：单独保存错题本内部页签，避免从知识点清单返回时丢失“薄弱分析”现场
    try {
      const saved = sessionStorage.getItem('exam-agent-mistakes-active-tab')
      return saved && ['manage', 'random', 'daily', 'stats', 'weakness'].includes(saved)
        ? saved as 'manage' | 'random' | 'daily' | 'stats' | 'weakness'
        : 'manage'
    } catch {
      return 'manage'
    }
  })
  const [randomItem, setRandomItem] = useState<WrongQuestion | null>(null)
  const [randomSeen, setRandomSeen] = useState<string[]>([])
  const [answerImage, setAnswerImage] = useState<File | null>(null)
  const [answerPreview, setAnswerPreview] = useState('')
  const [recognizedAnswer, setRecognizedAnswer] = useState('')
  const [ocrLoading, setOcrLoading] = useState(false)
  const [gradingLoading, setGradingLoading] = useState(false)
  const [gradingResult, setGradingResult] = useState('')
  const [practiceError, setPracticeError] = useState('')
  const [practiceRecords, setPracticeRecords] = useState<PracticeRecord[]>([])
  const [historyOpenId, setHistoryOpenId] = useState<string | null>(null)
  const [dailyItem, setDailyItem] = useState<WrongQuestion | null>(null)
  const [dailyPool, setDailyPool] = useState<Array<{ item: WrongQuestion; refs: string[] }>>([])
  const [dailyIndex, setDailyIndex] = useState(0)
  const [dailyReferences, setDailyReferences] = useState<WrongQuestion[]>([])
  const [dailyLoading, setDailyLoading] = useState(false)
  const [dailyError, setDailyError] = useState('')
  const [dailyRevealed, setDailyRevealed] = useState(false)
  const [items, setItems] = useState<WrongQuestion[]>([])
  const [chapters, setChapters] = useState<StudyChapter[]>([])
  const [knowledgePoints, setKnowledgePoints] = useState<KnowledgePoint[]>([])
  const planDate = new Date().toLocaleDateString('sv-SE')
  const planStorageKey = `exam-agent-review-plan-${planDate}`
  const [completedPlanTasks, setCompletedPlanTasks] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`exam-agent-review-plan-${new Date().toLocaleDateString('sv-SE')}`) || '[]') as string[] }
    catch { return [] }
  })
  const [subject, setSubject] = useState('全部学科')
  const [query, setQuery] = useState('')
  const [relatedQuestionIds, setRelatedQuestionIds] = useState<string[] | null>(null)
  const [relatedFilterTitle, setRelatedFilterTitle] = useState('')
  const [chapterFilter, setChapterFilter] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<WrongQuestion | null>(null)
  const [error, setError] = useState('')
  const [openFilter, setOpenFilter] = useState<'subject' | 'chapter' | null>(null)
  const [editChapterOpen, setEditChapterOpen] = useState(false)

  // 持久化错题本内部页签和内部返回栈。
  // 例如：薄弱分析 -> 查看知识点 -> 刷新 -> 返回，仍回到薄弱分析。
  useEffect(() => {
    try {
      sessionStorage.setItem('exam-agent-mistakes-active-tab', activeTab)
      sessionStorage.setItem(
        'exam-agent-mistakes-internal-history',
        JSON.stringify(internalHistory)
      )
    } catch (e) {
      console.error('保存错题本页面状态失败：', e)
    }
  }, [activeTab, internalHistory])

  useEffect(() => {
    void Promise.all([getWrongQuestions(), getPracticeRecords(), getKnowledgePoints()])
      .then(([questions, records, points]) => { setItems(questions); setPracticeRecords(records); setKnowledgePoints(points) })
      .catch(e => setError(String(e)))
  }, [])
  useEffect(() => () => { if (answerPreview) URL.revokeObjectURL(answerPreview) }, [answerPreview])
  useEffect(() => {
    void getChapters()
      .then(setChapters)
      .catch(e => setError(String(e)))
    setChapterFilter('')
  }, [subject])
  const chapterScope = useMemo(() => {
    if (!chapterFilter) return null
    const ids = new Set<string>([chapterFilter])
    const addChildren = (parentId: string) => {
      chapters.filter(chapter => chapter.parentId === parentId).forEach(child => {
        ids.add(child.id)
        addChildren(child.id)
      })
    }
    addChildren(chapterFilter)
    return ids
  }, [chapters, chapterFilter])
  const filtered = useMemo(() => items.filter(item => {
    if (relatedQuestionIds && !relatedQuestionIds.includes(item.id)) return false
    const normalizedQuery = query.trim().toLocaleLowerCase()
    const mappedPointTerms = knowledgePoints
      .filter(point => point.subject === item.subject && item.knowledgePoints.some(name => {
        const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/[\s，。；：、,.;:（）()【】\[\]]/g, '')
        const names = [point.title, ...(point.tags ?? [])].map(normalize)
        return names.includes(normalize(name))
      }))
      .flatMap(point => [point.title, ...(point.tags ?? [])])
    const searchable = [item.title, item.question, ...item.knowledgePoints, ...mappedPointTerms].join(' ').toLocaleLowerCase()
    return (subject === '全部学科' || item.subject === subject) &&
      (!chapterScope || (!!item.chapterId && chapterScope.has(item.chapterId))) &&
      (!normalizedQuery || searchable.includes(normalizedQuery))
  }), [items, subject, query, chapterScope, relatedQuestionIds, knowledgePoints])

  const weaknessRows = useMemo(() => {
    const normalize = (value: string) => value.trim().toLowerCase().replace(/[\s，。；：、,.;:（）()【】\[\]]/g, '')
    return knowledgePoints.map(point => {
      const names = new Set([point.title, ...(point.tags ?? [])].map(normalize).filter(Boolean))
      const related = items.filter(item => item.subject === point.subject && item.knowledgePoints.some(name => names.has(normalize(name))))
      const records = practiceRecords.filter(record => related.some(item => item.id === record.questionId))
      const failed = records.filter(record => record.judgment === 'incorrect' || record.judgment === 'partial').length
      const scored = records.filter(record => record.score !== null)
      const average = scored.length ? scored.reduce((sum, row) => sum + (row.score ?? 0), 0) / scored.length : null
      const pending = related.filter(item => !item.masteryStatus || item.masteryStatus === 'pending').length
      const reviewing = related.filter(item => item.masteryStatus === 'reviewing').length
      const score = failed * 2 + pending * 1.2 + reviewing * 0.5 + (average !== null && average < 60 ? 2 : average !== null && average < 80 ? 1 : 0)
      const evidence = related.length >= 2 || failed >= 2 || (related.length >= 1 && records.length >= 2 && (failed >= 1 || (average !== null && average < 70)))
      const chapter = chapters.find(row => row.id === point.chapterId)
      return { point, related, records, failed, average, pending, reviewing, score, evidence, chapterName: chapter?.name ?? '未归类章节' }
    }).filter(row => row.evidence && row.related.length > 0).sort((a, b) => b.score - a.score || b.failed - a.failed || b.related.length - a.related.length)
  }, [knowledgePoints, items, practiceRecords, chapters])

  const reviewPlan = useMemo(() => weaknessRows.slice(0, 5).map(row => ({
    id: row.point.id, title: row.point.title, subject: row.point.subject, chapterName: row.chapterName,
    questionCount: Math.min(5, Math.max(2, row.related.length)), relatedCount: row.related.length,
    completed: completedPlanTasks.includes(row.point.id), relatedIds: row.related.map(item => item.id), tags: row.point.tags ?? [],
  })), [weaknessRows, completedPlanTasks])

  async function togglePlanTask(pointId: string) {
    const wasCompleted = completedPlanTasks.includes(pointId)
    setCompletedPlanTasks(current => {
      const next = current.includes(pointId) ? current.filter(id => id !== pointId) : [...current, pointId]
      localStorage.setItem(planStorageKey, JSON.stringify(next))
      return next
    })
    if (!wasCompleted) {
      const target = weaknessRows.find(row => row.point.id === pointId)
      if (target) {
        const updates = await Promise.all(target.related.filter(item => !item.masteryStatus || item.masteryStatus === 'pending').map(item => updateWrongQuestion(item.id, { masteryStatus: 'reviewing' })))
        const byId = new Map<string, WrongQuestion>()
        updates.forEach(item => { if (item) byId.set(item.id, item) })
        setItems(current => current.map(item => byId.get(item.id) ?? item))
      }
    }
  }

  function openRelatedMistakes(title: string, ids: string[]) {
    // 暂存跳转前的薄弱分析现场，返回时恢复到原来的页签和筛选状态
    setInternalHistory(previous => [...previous, {
      activeTab, subject, query, relatedQuestionIds,
      relatedFilterTitle, chapterFilter, expandedId,
    }])
    setSubject('全部学科')
    setChapterFilter('')
    setQuery('')
    setRelatedQuestionIds(ids)
    setRelatedFilterTitle(title)
    setActiveTab('manage')
  }

  function restorePreviousMistakesView() {
    if (internalHistory.length === 0) return false
    const snapshot = internalHistory[internalHistory.length - 1]
    setActiveTab(snapshot.activeTab)
    setSubject(snapshot.subject)
    setQuery(snapshot.query)
    setRelatedQuestionIds(snapshot.relatedQuestionIds)
    setRelatedFilterTitle(snapshot.relatedFilterTitle)
    setChapterFilter(snapshot.chapterFilter)
    setExpandedId(snapshot.expandedId)
    setInternalHistory(previous => previous.slice(0, -1))
    return true
  }

  useEffect(() => {
    onRegisterBackHandler(internalHistory.length > 0 ? restorePreviousMistakesView : null)
  }, [internalHistory.length])

  useEffect(() => () => onRegisterBackHandler(null), [])

  function clearRelatedMistakeFilter() { setRelatedQuestionIds(null); setRelatedFilterTitle('') }

  async function remove(item: WrongQuestion) {
    if (!window.confirm(`确定删除“${item.title}”吗？`)) return
    await deleteWrongQuestion(item.id); setItems(current => current.filter(row => row.id !== item.id))
  }
  async function saveEdit() {
    if (!editing) return
    const selectedChapter = chapters.find(ch => ch.id === editing.chapterId)
    const chapterPath: string[] = []
    let cursor = selectedChapter
    while (cursor) {
      chapterPath.unshift(cursor.name)
      cursor = cursor.parentId ? chapters.find(ch => ch.id === cursor!.parentId) : undefined
    }
    const updated = await updateWrongQuestion(editing.id, { title: editing.title, question: editing.question, answer: editing.answer, explanation: editing.explanation, gradingCriteria: editing.gradingCriteria, knowledgePoints: editing.knowledgePoints, chapterName: selectedChapter?.name, chapterPath })
    if (updated) setItems(current => current.map(row => row.id === updated.id ? updated : row))
    setEditing(null)
  }


  function drawRandom() {
    if (!items.length) return
    let pool = items.filter(item => !randomSeen.includes(item.id))
    if (!pool.length) { pool = items; setRandomSeen([]) }
    const chosen = pool[Math.floor(Math.random() * pool.length)]
    setRandomItem(chosen)
    setRandomSeen(current => current.includes(chosen.id) ? current : [...current, chosen.id])
    setAnswerImage(null)
    setRecognizedAnswer('')
    setGradingResult('')
    setPracticeError('')
    setAnswerPreview(current => { if (current) URL.revokeObjectURL(current); return '' })
  }

  function chooseAnswerImage(file?: File) {
    if (!file) return
    if (!file.type.startsWith('image/')) { setPracticeError('请上传 JPG、PNG、WEBP 等图片文件。'); return }
    if (file.size > 10 * 1024 * 1024) { setPracticeError('图片不能超过 10 MB，请压缩后再上传。'); return }
    setAnswerPreview(current => { if (current) URL.revokeObjectURL(current); return URL.createObjectURL(file) })
    setAnswerImage(file)
    setRecognizedAnswer('')
    setGradingResult('')
    setPracticeError('')
  }

  async function recognizePracticeAnswer() {
    if (!answerImage) { setPracticeError('请先上传手写答案图片。'); return }
    setOcrLoading(true); setPracticeError('')
    try {
      const result = await recognizeNoteImage(answerImage)
      if (!result.cleanedText.trim()) throw new Error('没有识别到有效文字，请换一张更清晰的图片。')
      setRecognizedAnswer(result.cleanedText)
    } catch (e) { setPracticeError(e instanceof Error ? e.message : 'OCR 识别失败，请重试。') }
    finally { setOcrLoading(false) }
  }

  async function gradePracticeAnswer() {
    if (!randomItem || !answerImage || !recognizedAnswer.trim()) { setPracticeError('请先识别并检查手写答案内容。'); return }
    setGradingLoading(true); setPracticeError(''); setGradingResult('')
    try {
      const prompt = [
        '你是严谨的考研阅卷老师。请根据题目、参考答案、解析和评分标准，对学生手写作答的 OCR 文本进行批改。',
        '要求：不要因为 OCR 的轻微格式差异误判；数学表达式需结合上下文理解；区分最终结论正确与推导过程正确。若 OCR 内容明显残缺或无法判断，明确说明，不要臆造。',
        '请按以下格式输出：## 总分：X/100；## 判定：正确/部分正确/错误/无法判断；## 得分点；## 失分点与错误原因；## 逐步批改；## 建议与参考解法。评分必须结合题目所给评分标准，并说明扣分依据。',
        `学科：${randomItem.subject}`, `题目：\n${randomItem.question}`, `参考答案：\n${randomItem.answer}`,
        `参考解析：\n${randomItem.explanation}`, `评分标准：\n${randomItem.gradingCriteria || '未提供，请按考研常规步骤给分。'}`,
        `学生作答（OCR 识别文本，可能存在识别误差）：\n${recognizedAnswer}`,
      ].join('\n\n')
      const result = await sendChatMessage([{ role: 'user', content: prompt }], randomItem.subject)
      setGradingResult(result)
      const scoreMatch = result.match(/(?:总分|得分|评分)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*\/\s*100/)
      const score = scoreMatch ? Number(scoreMatch[1]) : null
      const judgment: PracticeRecord['judgment'] = /判定\s*[:：]?\s*正确/.test(result) && !/部分正确/.test(result)
        ? 'correct' : /部分正确/.test(result) ? 'partial' : /判定\s*[:：]?\s*错误/.test(result) ? 'incorrect' : 'unknown'
      const record = await savePracticeRecord({
        questionId: randomItem.id, questionTitle: randomItem.title, subject: randomItem.subject,
        chapterName: randomItem.chapterName, answerImage, recognizedAnswer, gradingResult: result, score, judgment,
      })
      const nextRecords = [record, ...practiceRecords]
      setPracticeRecords(nextRecords)
      const correctAttempts = nextRecords.filter(row => row.questionId === randomItem.id && row.judgment === 'correct').length
      const masteryStatus = correctAttempts >= 2 ? 'mastered' : 'reviewing'
      const updated = await updateWrongQuestion(randomItem.id, { masteryStatus })
      if (updated) setItems(current => current.map(row => row.id === updated.id ? updated : row))
    } catch (e) { setPracticeError(e instanceof Error ? e.message : 'AI 批改失败，请重试。') }
    finally { setGradingLoading(false) }
  }

  const dailyCacheKey = `exam-agent-daily-question-pool-${new Date().toLocaleDateString('sv-SE')}`

  useEffect(() => {
    try {
      const cached = localStorage.getItem(dailyCacheKey)
      if (!cached) return
      const pool = JSON.parse(cached) as Array<{ item: WrongQuestion; refs: string[] }>
      if (!Array.isArray(pool) || !pool.length) return
      setDailyPool(pool)
      setDailyIndex(pool.length - 1)
      setDailyItem(pool[pool.length - 1].item)
      setDailyReferences(items.filter(item => pool[pool.length - 1].refs.includes(item.id)))
    } catch {
      localStorage.removeItem(dailyCacheKey)
    }
  }, [items.length])

  async function generateDaily() {
    if (!items.length) { setDailyError('错题集为空，请先加入一些错题。'); return }
    setDailyLoading(true)
    setDailyError('')
    try {
      const refs = [...items].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.min(5, items.length))
      const context = refs.map((item, index) =>
        `参考错题${index + 1}（ID:${item.id}；学科:${item.subject}；章节:${item.chapterName ?? '未标注'}；知识点:${item.knowledgePoints.join('、')}）：${item.question}\n解析：${item.explanation}`
      ).join('\n\n')
      const prompt = `请根据以下个人错题生成一道针对薄弱知识点的每日练习题，不要照抄原题。只返回 JSON，不要代码围栏，格式：{"title":"标题","question":"题目","type":"题型","difficulty":"难度","answer":"答案","explanation":"解析","gradingCriteria":"评分标准","knowledgePoints":["知识点"]}。\n\n${context}`
      const reply = await sendChatMessage([{ role: 'user', content: prompt }], refs[0]?.subject ?? '自动识别')
      const jsonText = reply.match(/\{[\s\S]*\}/)?.[0]
      if (!jsonText) throw new Error('AI 返回内容无法解析，请重试。')
      const data = JSON.parse(jsonText) as Record<string, unknown>
      const primary = refs[0]
      const dailyId = `daily-${new Date().toLocaleDateString('sv-SE')}-${Date.now()}`
      const generated: WrongQuestion = {
        id: dailyId, subject: primary.subject, chapterId: primary.chapterId,
        chapterName: primary.chapterName, chapterPath: primary.chapterPath,
        title: String(data.title ?? '每日一问'), question: String(data.question ?? ''),
        type: String(data.type ?? '综合题'), difficulty: String(data.difficulty ?? '适中'),
        answer: String(data.answer ?? ''), explanation: String(data.explanation ?? ''),
        gradingCriteria: String(data.gradingCriteria ?? ''),
        knowledgePoints: Array.isArray(data.knowledgePoints) ? data.knowledgePoints.map(String) : primary.knowledgePoints,
        source: 'generated', sourceQuestionId: dailyId, createdAt: Date.now(), updatedAt: Date.now(),
      }
      if (!generated.question.trim()) throw new Error('AI 没有返回有效题目。')
      const nextPool = [...dailyPool, { item: generated, refs: refs.map(item => item.id) }]
      setDailyPool(nextPool)
      setDailyIndex(nextPool.length - 1)
      setDailyItem(generated)
      setDailyReferences(refs)
      setDailyRevealed(false)
      localStorage.setItem(dailyCacheKey, JSON.stringify(nextPool))
    } catch (e) { setDailyError(e instanceof Error ? e.message : '每日一问生成失败。') }
    finally { setDailyLoading(false) }
  }

  function selectDaily(index: number) {
    const record = dailyPool[index]
    if (!record) return
    setDailyIndex(index)
    setDailyItem(record.item)
    setDailyReferences(items.filter(item => record.refs.includes(item.id)))
    setDailyRevealed(false)
  }

  async function saveDailyToMistakes() {
    if (!dailyItem) return
    const saved = await createWrongQuestion({
      subject: dailyItem.subject, chapterId: dailyItem.chapterId, chapterName: dailyItem.chapterName,
      chapterPath: dailyItem.chapterPath, title: dailyItem.title, question: dailyItem.question,
      type: dailyItem.type, difficulty: dailyItem.difficulty, answer: dailyItem.answer,
      explanation: dailyItem.explanation, gradingCriteria: dailyItem.gradingCriteria,
      knowledgePoints: dailyItem.knowledgePoints, source: 'generated',
      sourceQuestionId: dailyItem.sourceQuestionId ?? dailyItem.id,
    })
    setItems(current => current.some(item => item.id === saved.id) ? current : [saved, ...current])
  }

  const openReference = (item: WrongQuestion) => {
    setActiveTab('manage'); setExpandedId(item.id); setQuery(item.title)
  }

  return <section className="mistakes-page">
    <div className="mistakes-heading"><div><h1>错题本</h1><p>集中管理练习中收藏的错题，后续可继续添加手写作答与 AI 批改记录。</p></div><span>{items.length} 道错题</span></div>
    <div className="mistakes-study-tabs">
      <button className={activeTab === 'manage' ? 'active' : ''} onClick={() => setActiveTab('manage')}>错题管理</button>
      <button className={activeTab === 'random' ? 'active' : ''} onClick={() => setActiveTab('random')}>随机练习</button>
      <button className={activeTab === 'daily' ? 'active' : ''} onClick={() => setActiveTab('daily')}>每日一问</button>
      <button className={activeTab === 'stats' ? 'active' : ''} onClick={() => setActiveTab('stats')}>复习统计</button>
      <button className={activeTab === 'weakness' ? 'active' : ''} onClick={() => setActiveTab('weakness')}>薄弱分析与计划</button>
    </div>
    {activeTab === 'weakness' && <div className="mistakes-practice-panel">
      <div className="mistakes-practice-head"><div><h2>薄弱知识点分析</h2><p>结合关联错题、练习判定、得分和掌握状态综合评估；单独做错一道题不会直接判定为薄弱点。</p></div></div>
      <div className="weakness-summary-grid">
        <div><strong>{weaknessRows.length}</strong><span>识别出的薄弱知识点</span></div>
        <div><strong>{weaknessRows.reduce((sum, row) => sum + row.related.length, 0)}</strong><span>关联错题数</span></div>
        <div><strong>{reviewPlan.length - completedPlanTasks.filter(id => reviewPlan.some(task => task.id === id)).length}/{reviewPlan.length}</strong><span>今日待完成任务</span></div>
      </div>
      <section className="weakness-section">
        <div className="weakness-section-heading"><h3>薄弱知识点排行</h3><span>按综合风险排序</span></div>
        {weaknessRows.length === 0 ? <p className="mistakes-empty">目前还没有足够的数据识别薄弱知识点。建议先为错题关联知识点，并完成几次手写练习与 AI 批改。</p> : weaknessRows.map((row, index) => <article className="weakness-point-card" key={row.point.id}>
          <div className="weakness-point-rank">{index + 1}</div><div className="weakness-point-main"><strong>{row.point.title}</strong><span>{row.point.subject} · {row.chapterName}</span><div className="weakness-metrics"><span>关联错题 {row.related.length}</span><span>错误/部分正确 {row.failed} 次</span><span>平均得分 {row.average === null ? '暂无' : `${Math.round(row.average)}分`}</span><span>待复习 {row.pending}</span></div></div>
          <button type="button" onClick={() => onNavigateToKnowledge({ id: row.point.id, subject: row.point.subject })}>查看知识点</button>
        </article>)}
      </section>
      <section className="weakness-section">
        <div className="weakness-section-heading"><h3>今日个性化复习计划</h3><span>{planDate}</span></div>
        <p className="weakness-plan-hint">优先安排排名靠前的薄弱知识点。每项建议从关联错题中练习指定数量，完成后勾选任务；完成状态会保存在当前浏览器。</p>
        {reviewPlan.length === 0 ? <p className="mistakes-empty">暂时没有可安排的薄弱知识点。积累练习记录后，这里会自动生成计划。</p> : reviewPlan.map(task => <article className={`weakness-plan-card${task.completed ? ' completed' : ''}`} key={task.id}>
          <label><input type="checkbox" checked={task.completed} onChange={() => togglePlanTask(task.id)}/><span><strong>{task.title}</strong><small>{task.subject} · {task.chapterName} · 建议练习 {task.questionCount} 题</small></span></label>
          <button type="button" className="weakness-related-tag" onClick={() => openRelatedMistakes(task.title, task.relatedIds)}>关联错题 {task.relatedCount} 道</button>
          <button type="button" onClick={() => openRelatedMistakes(task.title, task.relatedIds)}>开始复习</button>
        </article>)}
        {reviewPlan.length > 0 && <div className="weakness-progress"><span>今日完成进度</span><strong>{reviewPlan.filter(task => task.completed).length}/{reviewPlan.length}</strong><div><i style={{ width: `${reviewPlan.length ? reviewPlan.filter(task => task.completed).length / reviewPlan.length * 100 : 0}%` }}/></div></div>}
      </section>
    </div>}
    {activeTab === 'random' && <div className="mistakes-practice-panel">
      <div className="mistakes-practice-head"><div><h2>随机练习</h2><p>随机抽取已保存错题，上传手写答案图片，经 OCR 识别后由 AI 批改。</p></div><button onClick={drawRandom} disabled={!items.length}>{randomItem ? '下一题' : '开始随机练习'}</button></div>
      {!items.length ? <p className="mistakes-empty">错题集还没有题目，请先添加错题。</p> : randomItem && <article className="mistake-card">
        <div className="question-tags"><span>{randomItem.subject}</span><span>{randomItem.type}</span><span>{randomItem.difficulty}</span></div>
        <h2>{randomItem.title}</h2><div className="mistake-question"><MarkdownContent content={randomItem.question} /></div>
        <section className="random-answer-workspace">
          <h3>上传手写答案</h3><p>支持 JPG、PNG、WEBP，单张图片不超过 10 MB。建议拍摄清晰、完整、无阴影的答案。</p>
          <label className="random-answer-upload"><input type="file" accept="image/*" onChange={e => chooseAnswerImage(e.target.files?.[0])}/><span>选择手写答案图片</span></label>
          {answerImage && <div className="random-answer-file"><span>{answerImage.name}（{(answerImage.size / 1024 / 1024).toFixed(2)} MB）</span><button type="button" onClick={() => { setAnswerImage(null); setRecognizedAnswer(''); setGradingResult(''); setAnswerPreview(current => { if (current) URL.revokeObjectURL(current); return '' }) }}>移除图片</button></div>}
          {answerPreview && <img className="random-answer-preview" src={answerPreview} alt="手写答案预览"/>}
          <button className="question-reveal-button" disabled={!answerImage || ocrLoading} onClick={() => void recognizePracticeAnswer()}>{ocrLoading ? '正在识别手写内容…' : '开始 OCR 识别'}</button>
          {recognizedAnswer && <div className="random-recognized-area"><h3>OCR 识别结果（可修改）</h3><textarea value={recognizedAnswer} onChange={e => setRecognizedAnswer(e.target.value)} rows={8}/><button className="random-grade-button" disabled={gradingLoading || !recognizedAnswer.trim()} onClick={() => void gradePracticeAnswer()}>{gradingLoading ? 'AI 正在批改…' : '提交 AI 批改'}</button></div>}
          {practiceError && <p className="question-error">{practiceError}</p>}
          {gradingResult && <div className="random-grading-result"><h3>AI 批改结果</h3><MarkdownContent content={gradingResult}/></div>}
        </section>
        <p className="mistakes-practice-count">本轮已抽取 {randomSeen.length} / {items.length} 道不同错题</p>
      </article>}
    </div>}
    {activeTab === 'daily' && <div className="mistakes-practice-panel">
      <div className="mistakes-practice-head"><div><h2>每日一问</h2><p>根据错题薄弱点生成新题；当天生成的所有题目都会暂存在本地，可反复查看。</p></div><button onClick={() => void generateDaily()} disabled={dailyLoading || !items.length}>{dailyLoading ? '正在生成…' : '再生成一道'}</button></div>
      {dailyError && <p className="question-error">{dailyError}</p>}
      {!items.length && <p className="mistakes-empty">错题集还没有题目，暂时无法分析薄弱点。</p>}
      {dailyPool.length > 0 && <div className="daily-question-pool"><span>今日题目（{dailyPool.length}）</span>{dailyPool.map((record, index) => <button key={record.item.id} className={index === dailyIndex ? 'active' : ''} onClick={() => selectDaily(index)}>第 {index + 1} 题</button>)}</div>}
      {dailyItem && <article className="mistake-card">
        <div className="question-tags"><span>{dailyItem.subject}</span><span>{dailyItem.type}</span><span>{dailyItem.difficulty}</span><span>每日一问</span></div>
        <h2>{dailyItem.title}</h2><div className="mistake-question"><MarkdownContent content={dailyItem.question}/></div>
        <button className="question-reveal-button" onClick={() => setDailyRevealed(v => !v)}>{dailyRevealed ? '收起答案与解析' : '显示答案与解析'}</button>
        {dailyRevealed && <div className="question-answer-area"><h3>参考答案</h3><MarkdownContent content={dailyItem.answer}/><h3>解题解析</h3><MarkdownContent content={dailyItem.explanation}/><h3>评分标准</h3><MarkdownContent content={dailyItem.gradingCriteria}/></div>}
        <div className="daily-reference-list"><h3>本题参考的错题</h3>{dailyReferences.map(ref => <button key={ref.id} onClick={() => openReference(ref)}>{ref.title}<span>查看原错题 →</span></button>)}</div>
        <button className="daily-save-button" disabled={items.some(item => item.sourceQuestionId === dailyItem.sourceQuestionId)} onClick={() => void saveDailyToMistakes()}>{items.some(item => item.sourceQuestionId === dailyItem.sourceQuestionId) ? '✓ 已加入错题集' : '＋ 加入错题集'}</button>
      </article>}
    </div>}
    {activeTab === 'stats' && <div className="mistakes-practice-panel">
      <div className="mistakes-practice-head"><div><h2>复习统计</h2><p>统计手写作答与 AI 批改历史，帮助追踪错题掌握情况。</p></div></div>
      <div className="mistakes-stats-grid">
        <div><strong>{practiceRecords.length}</strong><span>累计练习次数</span></div>
        <div><strong>{items.filter(item => item.masteryStatus === 'pending' || !item.masteryStatus).length}</strong><span>待复习</span></div>
        <div><strong>{items.filter(item => item.masteryStatus === 'reviewing').length}</strong><span>复习中</span></div>
        <div><strong>{items.filter(item => item.masteryStatus === 'mastered').length}</strong><span>已掌握</span></div>
        <div><strong>{practiceRecords.length ? Math.round(practiceRecords.filter(row => row.judgment === 'correct').length / practiceRecords.length * 100) : 0}%</strong><span>完全正确率</span></div>
      </div>
      <h3 className="mistakes-history-title">最近练习记录</h3>
      {practiceRecords.length === 0 ? <p className="mistakes-empty">还没有练习记录。完成一次手写答案批改后，这里会显示历史记录。</p> :
        practiceRecords.slice(0, 50).map(record => <article className="mistakes-history-card" key={record.id}>
          <div><strong>{record.questionTitle}</strong><span>{record.subject}{record.chapterName ? ` · ${record.chapterName}` : ''}</span></div>
          <div><b>{record.score === null ? '未提取分数' : `${record.score}/100`}</b><span>{record.judgment === 'correct' ? '正确' : record.judgment === 'partial' ? '部分正确' : record.judgment === 'incorrect' ? '错误' : '无法判断'}</span></div>
          <time>{new Date(record.createdAt).toLocaleString()}</time>
          <details><summary>查看本次批改</summary><p>OCR 识别结果：{record.recognizedAnswer}</p><MarkdownContent content={record.gradingResult}/></details>
        </article>)}
    </div>}
    {activeTab === 'manage' && <>
    <div className="mistakes-toolbar">
      {relatedQuestionIds && <div className="mistakes-related-filter"><span>正在查看「{relatedFilterTitle}」的关联错题（{relatedQuestionIds.length} 道）</span><button type="button" onClick={clearRelatedMistakeFilter}>清除筛选</button></div>}
      <div className="mistakes-search"><Search size={17} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索题目、知识点…" /></div>
      <MistakeFilterSelect value={subject} options={SUBJECTS.map(s => ({ value: s, label: s }))}
        open={openFilter === 'subject'} onToggle={() => setOpenFilter(current => current === 'subject' ? null : 'subject')}
        onChange={value => { setSubject(value); setOpenFilter(null) }} />
      {subject !== '全部学科' && <MistakeChapterSelect chapters={chapters.filter(ch => ch.subject === subject)} value={chapterFilter}
        open={openFilter === 'chapter'} onToggle={() => setOpenFilter(current => current === 'chapter' ? null : 'chapter')}
        onChange={value => { setChapterFilter(value); setOpenFilter(null) }} />}
    </div>
    {error && <p className="question-error">{error}</p>}
    {filtered.length === 0 ? <div className="mistakes-empty"><BookOpen size={30} /><h3>还没有错题</h3><p>可以在智能出题页面点击「加入错题集」保存题目。</p></div> :
      filtered.map(item => <article className="mistake-card" key={item.id}>
        <div className="mistake-card-head"><div><div className="question-tags">
          <span>{item.subject}</span>
          {item.chapterId && <span>{chapters.find(ch => ch.id === item.chapterId)?.name ?? item.chapterName ?? '章节已不存在'}</span>}
          <span>{item.type}</span><span>{item.difficulty}</span>
          <span>{item.source === 'generated' ? '智能出题' : '手动添加'}</span>
        </div><h2>{item.title}</h2></div>
          <div className="mistake-actions"><button onClick={() => setEditing(item)} title="编辑"><Pencil size={16} /></button><button onClick={() => void remove(item)} title="删除"><Trash2 size={16} /></button></div>
        </div>
        <div className="mistake-question"><MarkdownContent content={item.question} /></div>
        {item.knowledgePoints.length > 0 && <p className="question-knowledge-tags">知识点：{item.knowledgePoints.join('、')}</p>}
        <div className="mistake-mastery-row">
          <span className={`mistake-mastery-status ${item.masteryStatus ?? 'pending'}`}>{item.masteryStatus === 'mastered' ? '已掌握' : item.masteryStatus === 'reviewing' ? '复习中' : '待复习'}</span>
          <div className="mistake-mastery-actions">
            {(['pending', 'reviewing', 'mastered'] as const).map(status => <button type="button" key={status}
              className={(item.masteryStatus ?? 'pending') === status ? 'active' : ''}
              onClick={async () => { const updated = await updateWrongQuestion(item.id, { masteryStatus: status }); if (updated) setItems(current => current.map(row => row.id === updated.id ? updated : row)) }}>
              {status === 'pending' ? '待复习' : status === 'reviewing' ? '复习中' : '已掌握'}
            </button>)}
          </div>
          <button type="button" onClick={() => setHistoryOpenId(historyOpenId === item.id ? null : item.id)}>练习记录（{practiceRecords.filter(row => row.questionId === item.id).length}）</button>
        </div>
        {historyOpenId === item.id && <div className="mistake-inline-history">{practiceRecords.filter(row => row.questionId === item.id).map(record => <div key={record.id}><b>{record.score === null ? '未提取分数' : `${record.score}/100`}</b> · {record.judgment === 'correct' ? '正确' : record.judgment === 'partial' ? '部分正确' : record.judgment === 'incorrect' ? '错误' : '无法判断'} · {new Date(record.createdAt).toLocaleString()}<details><summary>查看批改详情</summary><p>{record.recognizedAnswer}</p><MarkdownContent content={record.gradingResult}/></details></div>)}</div>}
                <button className="question-reveal-button" onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}>{expandedId === item.id ? <ChevronUp size={16} /> : <ChevronDown size={16} />} {expandedId === item.id ? '收起答案与解析' : '查看答案与解析'}</button>
        {expandedId === item.id && <div className="question-answer-area"><h3>参考答案</h3><MarkdownContent content={item.answer} /><h3>解题解析</h3><MarkdownContent content={item.explanation} /><h3>评分标准</h3><MarkdownContent content={item.gradingCriteria} /></div>}
      </article>)
    }
    {editing && <div className="mistake-modal-backdrop"><div className="mistake-modal"><div className="mistake-modal-head"><h2>编辑错题</h2><button type="button" onClick={() => setEditing(null)} aria-label="关闭编辑错题" title="关闭"><X size={18} /></button></div>
      <label>所属章节<MistakeChapterSelect chapters={chapters.filter(ch => ch.subject === editing.subject)} value={editing.chapterId ?? ''} open={editChapterOpen} onToggle={() => setEditChapterOpen(v => !v)} onChange={value => { setEditing({ ...editing, chapterId: value || undefined }); setEditChapterOpen(false) }} /></label>
      <label>题目标题<input value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} /></label>
      <label>题目内容<textarea value={editing.question} onChange={e => setEditing({ ...editing, question: e.target.value })} /></label>
      <label>参考答案<textarea value={editing.answer} onChange={e => setEditing({ ...editing, answer: e.target.value })} /></label>
      <label>解题解析<textarea value={editing.explanation} onChange={e => setEditing({ ...editing, explanation: e.target.value })} /></label>
      <label>评分标准<textarea value={editing.gradingCriteria} onChange={e => setEditing({ ...editing, gradingCriteria: e.target.value })} /></label>
      <div className="mistake-modal-actions"><button onClick={() => setEditing(null)}>取消</button><button onClick={() => void saveEdit()}><Save size={16} />保存修改</button></div>
    </div></div>}
    </>}
  </section>
}
