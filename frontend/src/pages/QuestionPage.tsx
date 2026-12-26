import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Sparkles, Eye, EyeOff, RefreshCw, BookOpen, AlertCircle, ChevronDown, ChevronRight, Folder, Check, BookmarkPlus } from 'lucide-react'
import MarkdownContent from '../features/chat/MarkdownContent'
import { sendChatMessage } from '../api/workerClient'
import { retrieveRelevantNotes } from '../api/knowledgeRetrieval'
import { getChapters } from '../database/chapters'
import { getKnowledgeBySubject } from '../database/knowledge'
import { getNotesBySubject } from '../database/notes'
import type { StudyChapter, KnowledgePoint, StudyNote } from '../database/db'
import { createWrongQuestion, getWrongQuestions } from '../database/wrongQuestions'

const SUBJECTS = [
  '高等数学', '线性代数', '概率论与数理统计',
  '数据结构', '计算机组成原理', '计算机网络', '操作系统',
]

const QUESTION_TYPES = ['不限', '选择题', '填空题', '计算题', '证明题', '简答题', '综合题', '代码/算法题']
const DIFFICULTIES = ['基础', '中等', '较难', '混合']

/** 返回所选章节及其全部下级章节 ID（支持多级嵌套）。 */
function getChapterScopeIds(chapters: StudyChapter[], selectedChapterId: string): string[] {
  if (!selectedChapterId) return []

  const included = new Set<string>([selectedChapterId])
  let changed = true
  while (changed) {
    changed = false
    for (const chapter of chapters) {
      if (chapter.parentId && included.has(chapter.parentId) && !included.has(chapter.id)) {
        included.add(chapter.id)
        changed = true
      }
    }
  }
  return [...included]
}


function createRoundId(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `round-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

type QuestionSelectOption = { value: string; label: string }

function QuestionSelect({
  value, options, open, onToggle, onChange, placeholder = '请选择',
}: {
  value: string
  options: QuestionSelectOption[]
  open: boolean
  onToggle: () => void
  onChange: (value: string) => void
  placeholder?: string
}) {
  const selected = options.find(option => option.value === value)
  return (
    <div className="question-custom-select">
      <button
        type="button"
        className={`question-select-trigger${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span>{selected?.label ?? placeholder}</span>
        <ChevronDown size={17} />
      </button>
      {open && (
        <div className="question-select-menu" role="listbox">
          {options.map(option => (
            <button
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`question-select-option${option.value === value ? ' selected' : ''}`}
              key={option.value}
              onClick={() => onChange(option.value)}
            >{option.label}</button>
          ))}
          {options.length === 0 && <div className="question-select-empty">暂无可选项</div>}
        </div>
      )}
    </div>
  )
}

type GeneratedQuestion = {
  title: string
  type: string
  difficulty: string
  question: string
  answer: string
  explanation: string
  gradingCriteria: string
  knowledgePoints?: string[]
  chapterId?: string
  chapterName?: string
  chapterPath?: string[]
}

function extractJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(cleaned) } catch { /* try extracting the JSON object */ }
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1))
  throw new Error('AI 返回内容不是有效 JSON，请点击重新生成。')
}

export default function QuestionPage() {
  const [subject, setSubject] = useState(SUBJECTS[0])
  const [chapters, setChapters] = useState<StudyChapter[]>([])
  const [knowledge, setKnowledge] = useState<KnowledgePoint[]>([])
  const [notes, setNotes] = useState<StudyNote[]>([])
  const [chapterId, setChapterId] = useState('')
  const [chapterDropdownOpen, setChapterDropdownOpen] = useState(false)
  const [activeSelect, setActiveSelect] = useState<string | null>(null)
  const [expandedChapterIds, setExpandedChapterIds] = useState<string[]>([])
  const [knowledgeId, setKnowledgeId] = useState('')
  const [difficulty, setDifficulty] = useState('中等')
  const [questionType, setQuestionType] = useState('不限')
  const [count, setCount] = useState('5')
  const [questions, setQuestions] = useState<GeneratedQuestion[]>(() => {
    try { const raw = sessionStorage.getItem('exam-agent-current-question-round'); const saved = raw ? JSON.parse(raw) : null; return Array.isArray(saved?.questions) ? saved.questions : [] } catch { return [] }
  })
  const [savedQuestionIndexes, setSavedQuestionIndexes] = useState<number[]>(() => {
    try { const raw = sessionStorage.getItem('exam-agent-current-question-round'); const saved = raw ? JSON.parse(raw) : null; return saved?.savedQuestionIndexes ?? [] } catch { return [] }
  })
  const [roundId, setRoundId] = useState(() => {
    try { const raw = sessionStorage.getItem('exam-agent-current-question-round'); const saved = raw ? JSON.parse(raw) : null; return saved?.roundId ?? createRoundId() } catch { return createRoundId() }
  })
  const [savingQuestionIndex, setSavingQuestionIndex] = useState<number | null>(null)
  const [roundMeta, setRoundMeta] = useState<{ subject: string; chapterId?: string } | null>(() => {
    try { const raw = sessionStorage.getItem('exam-agent-current-question-round'); const saved = raw ? JSON.parse(raw) : null; return saved?.subject ? { subject: saved.subject, chapterId: saved.chapterId } : null } catch { return null }
  })
  const [revealed, setRevealed] = useState<Record<number, boolean>>(() => {
    try { const raw = sessionStorage.getItem('exam-agent-current-question-round'); const saved = raw ? JSON.parse(raw) : null; return saved?.revealed ?? {} } catch { return {} }
  })
  useEffect(() => {
    try { sessionStorage.setItem('exam-agent-current-question-round', JSON.stringify({ questions, revealed, subject: roundMeta?.subject ?? subject, chapterId: roundMeta?.chapterId ?? chapterId, savedQuestionIndexes, roundId })) }
    catch (error) { console.warn('暂存本轮题目失败：', error) }
  }, [questions, revealed, subject, chapterId, roundMeta, savedQuestionIndexes, roundId])
  // 错题本记录是“已加入”状态的唯一依据；删除后重新进入页面会自动恢复按钮。
  useEffect(() => {
    let cancelled = false
    void getWrongQuestions().then(items => {
      if (cancelled) return
      const ids = new Set(items.map(item => item.sourceQuestionId).filter(Boolean))
      setSavedQuestionIndexes(questions.reduce<number[]>((result, _item, index) => {
        if (ids.has(`${roundId}-${index}`)) result.push(index)
        return result
      }, []))
    }).catch(error => console.warn('同步错题集状态失败：', error))
    return () => { cancelled = true }
  }, [questions, roundId])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [sourceSummary, setSourceSummary] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [chapterRows, knowledgeRows, noteRows] = await Promise.all([
          getChapters(subject), getKnowledgeBySubject(subject), getNotesBySubject(subject),
        ])
        if (cancelled) return
        setChapters(chapterRows)
        setKnowledge(knowledgeRows)
        setNotes(noteRows)
        setChapterId(current => chapterRows.some(item => item.id === current) ? current : '')
        setKnowledgeId(current => knowledgeRows.some(item => item.id === current) ? current : '')
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : '读取本地学习资料失败')
      }
    }
    void load()
    return () => { cancelled = true }
  }, [subject])

  const chapterScopeIds = useMemo(
    () => getChapterScopeIds(chapters, chapterId),
    [chapters, chapterId],
  )

  const availableKnowledge = useMemo(() => {
    if (!chapterId) return knowledge
    const scope = new Set(chapterScopeIds)
    return knowledge.filter(item => item.chapterId != null && scope.has(item.chapterId))
  }, [knowledge, chapterId, chapterScopeIds])

  async function generateQuestions() {
    const requestedCount = count.trim() === '' ? NaN : Number(count)
    if (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 10) {
      setError('出题数量必须为 1–10 道整数。')
      return
    }
    setLoading(true)
    setError('')
    setSourceSummary('')
    try {
      const selectedChapter = chapters.find(item => item.id === chapterId)
      const selectedPoint = knowledge.find(item => item.id === knowledgeId)
      const query = [subject, selectedChapter?.name, selectedPoint?.title, questionType]
        .filter(Boolean).join(' ')
      const retrieved = await retrieveRelevantNotes(query, subject, 5, chapterId ? chapterScopeIds : undefined)
      const chapterScope = new Set(chapterScopeIds)
      const chapterNotes = notes.filter(note => !chapterId || (note.chapterId != null && chapterScope.has(note.chapterId)))
      const relevantNotes = retrieved.length > 0 ? retrieved : chapterNotes.slice(0, 5).map(note => ({
        title: note.title || '未命名笔记', subject: note.subject,
        content: note.correctedText.slice(0, 1800), score: 1,
      }))
      const knowledgeContext = [
        ...knowledge
          .filter(point => (!chapterId || (point.chapterId != null && chapterScope.has(point.chapterId))) && (!knowledgeId || point.id === knowledgeId))
          .slice(0, 8)
          .map(point => ({ title: `知识点：${point.title}`, subject: point.subject, content: point.content })),
        ...relevantNotes.map(note => ({ title: `个人笔记：${note.title}`, subject: note.subject, content: note.content })),
      ]
      const allowedChapters = chapters.filter(item => !chapterId || chapterScope.has(item.id))
      const chapterOptions = allowedChapters.map(item => ({ id: item.id, name: item.name, parentId: item.parentId }))
      const prompt = `你是严谨的中国研究生入学考试辅导老师。请根据用户提供的个人笔记和知识点生成练习题。\n\n出题要求：\n- 学科：${subject}\n- 章节范围：${selectedChapter?.name ?? '不限'}${chapterId ? '（包含该章节下的所有层级子章节）' : ''}\n- 可用章节及真实 ID：${JSON.stringify(chapterOptions)}\n- 每道题必须单独填写 chapterId，选择最具体且最匹配的章节；只能从可用章节 ID 中选择，不得编造。没有合适章节时填写空字符串。\n- 指定知识点：${selectedPoint?.title ?? '由你根据资料选择'}\n- 难度：${difficulty}\n- 题型：${questionType}\n- 数量：${requestedCount}\n- 优先考查个人资料中明确出现的知识，不得声称资料中没有的内容来自用户笔记。资料不足时可使用该学科通用考研知识，但要在题目说明中标注“通用考点补充”。\n- 题目必须完整、条件明确、答案可验证；数一公式使用 LaTeX。408 题目中的代码放入代码块。\n- 每题都要提供参考答案、详细解析和评分标准；不要省略。\n- 只输出合法 JSON，不要 Markdown 代码围栏、不要 JSON 之外的说明。\n\nJSON 格式：{"questions":[{"title":"题目标题","type":"题型","difficulty":"难度","question":"题目正文","answer":"参考答案","explanation":"详细解析","gradingCriteria":"评分标准","knowledgePoints":["知识点"],"chapterId":"可用章节真实 ID"}]}\n\n请确保 questions 数组恰好包含 ${requestedCount} 道题。`
      const reply = await sendChatMessage([{ role: 'user', content: prompt }], subject, knowledgeContext)
      const parsed = extractJson(reply) as { questions?: GeneratedQuestion[] }
      if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        throw new Error('AI 没有返回题目列表，请重新生成。')
      }
      const allowedIds = new Set(allowedChapters.map(item => item.id))
      const normalized = parsed.questions.slice(0, requestedCount).map((item, index) => {
        const assignedId = item.chapterId && allowedIds.has(item.chapterId) ? item.chapterId : (chapterId || undefined)
        const assignedChapter = chapters.find(ch => ch.id === assignedId)
        const path: string[] = []
        let cursor = assignedChapter
        while (cursor) {
          path.unshift(cursor.name)
          cursor = cursor.parentId ? chapters.find(ch => ch.id === cursor!.parentId) : undefined
        }
        return {
          title: item.title || `练习题 ${index + 1}`,
          type: item.type || questionType,
          difficulty: item.difficulty || difficulty,
          question: item.question || '',
          answer: item.answer || '暂未提供参考答案',
          explanation: item.explanation || '暂未提供解析',
          gradingCriteria: item.gradingCriteria || '暂未提供评分标准',
          knowledgePoints: Array.isArray(item.knowledgePoints) ? item.knowledgePoints : [],
          chapterId: assignedId, chapterName: assignedChapter?.name, chapterPath: path,
        }
      }).filter(item => item.question.trim())
      if (normalized.length === 0) throw new Error('生成结果中没有有效题目，请重试。')
      setQuestions(normalized)
      setRevealed({})
      setSavedQuestionIndexes([])
      setRoundId(createRoundId())
      setRoundMeta({ subject, chapterId: chapterId || undefined })
      setSourceSummary(`本次读取了 ${knowledgeContext.length} 条个人知识资料（知识点与笔记）。`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成题目失败，请检查 Worker 连接后重试。')
    } finally {
      setLoading(false)
    }
  }

  async function addToMistakes(item: GeneratedQuestion, index: number) {
    setSavingQuestionIndex(index)
    setError('')
    try {
      await createWrongQuestion({
        subject: roundMeta?.subject ?? subject, chapterId: item.chapterId || roundMeta?.chapterId || undefined,
        chapterName: item.chapterName, chapterPath: item.chapterPath,
        title: item.title, question: item.question, type: item.type, difficulty: item.difficulty,
        answer: item.answer, explanation: item.explanation, gradingCriteria: item.gradingCriteria,
        knowledgePoints: item.knowledgePoints ?? [], source: 'generated',
        sourceQuestionId: `${roundId}-${index}`,
      })
      setSavedQuestionIndexes(current => current.includes(index) ? current : [...current, index])
    } catch (err) { setError(err instanceof Error ? err.message : '加入错题集失败，请重试。') }
    finally { setSavingQuestionIndex(null) }
  }

  return (
    <section className="question-page">
      <div className="question-intro">
        <div className="question-intro-icon"><Sparkles size={22} /></div>
        <div>
          <h1>智能出题</h1>
          <p>结合你的个人笔记与知识点生成考研练习。答案默认隐藏，完成作答后再查看。</p>
        </div>
      </div>

      <div className="question-config">
        <div className="question-field">
          <label>考试学科</label>
          <QuestionSelect
            value={subject}
            options={SUBJECTS.map(item => ({ value: item, label: item }))}
            open={activeSelect === 'subject'}
            onToggle={() => { setChapterDropdownOpen(false); setActiveSelect(current => current === 'subject' ? null : 'subject') }}
            onChange={value => { setSubject(value); setActiveSelect(null) }}
          />
        </div>
        <div className="question-field question-chapter-field">
          <label>章节范围</label>
          <div className="question-chapter-picker">
            <button
              type="button"
              className={`question-chapter-trigger${chapterDropdownOpen ? ' is-open' : ''}`}
              aria-expanded={chapterDropdownOpen}
              onClick={() => { setActiveSelect(null); setChapterDropdownOpen(open => !open) }}
            >
              <span>{chapterId ? chapters.find(item => item.id === chapterId)?.name ?? '选择章节' : '全部章节'}</span>
              <ChevronDown size={17} />
            </button>
            {chapterDropdownOpen && (
              <div className="question-chapter-menu">
                <button
                  type="button"
                  className={`question-chapter-option question-chapter-all${!chapterId ? ' selected' : ''}`}
                  onClick={() => { setChapterId(''); setKnowledgeId(''); setChapterDropdownOpen(false) }}
                >全部章节</button>
                {(() => {
                  const childrenByParent = new Map<string | null, StudyChapter[]>()
                  chapters.forEach(item => {
                    const key = item.parentId ?? null
                    const list = childrenByParent.get(key) ?? []
                    list.push(item)
                    childrenByParent.set(key, list)
                  })
                  const renderNodes = (parentId: string | null, depth: number): ReactNode =>
                    (childrenByParent.get(parentId) ?? []).map(item => {
                      const children = childrenByParent.get(item.id) ?? []
                      const expanded = expandedChapterIds.includes(item.id)
                      return (
                        <div className="question-chapter-node" key={item.id}>
                          <div className={`question-chapter-option${chapterId === item.id ? ' selected' : ''}`} style={{ paddingLeft: 10 + depth * 19 }}>
                            <button
                              type="button"
                              className="question-chapter-toggle"
                              aria-label={expanded ? `收起${item.name}` : `展开${item.name}`}
                              disabled={children.length === 0}
                              onClick={() => setExpandedChapterIds(current => expanded ? current.filter(id => id !== item.id) : [...current, item.id])}
                            >
                              {children.length > 0 ? (expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />) : <span className="question-chapter-toggle-placeholder" />}
                            </button>
                            <button
                              type="button"
                              className="question-chapter-name"
                              onClick={() => { setChapterId(item.id); setKnowledgeId(''); setChapterDropdownOpen(false) }}
                            >
                              <Folder size={15} />
                              <span>{item.name}</span>
                            </button>
                          </div>
                          {expanded && children.length > 0 && <div className="question-chapter-children">{renderNodes(item.id, depth + 1)}</div>}
                        </div>
                      )
                    })
                  return renderNodes(null, 0)
                })()}
                {chapters.length === 0 && <div className="question-chapter-empty">当前学科还没有章节</div>}
              </div>
            )}
          </div>
        </div>
        <div className="question-field">
          <label>指定知识点</label>
          <QuestionSelect
            value={knowledgeId}
            options={[{ value: '', label: '自动选择' }, ...availableKnowledge.map(item => ({ value: item.id, label: item.title }))]}
            open={activeSelect === 'knowledge'}
            onToggle={() => { setChapterDropdownOpen(false); setActiveSelect(current => current === 'knowledge' ? null : 'knowledge') }}
            onChange={value => { setKnowledgeId(value); setActiveSelect(null) }}
          />
        </div>
        <div className="question-field">
          <label>题目类型</label>
          <QuestionSelect
            value={questionType}
            options={QUESTION_TYPES.map(item => ({ value: item, label: item }))}
            open={activeSelect === 'type'}
            onToggle={() => { setChapterDropdownOpen(false); setActiveSelect(current => current === 'type' ? null : 'type') }}
            onChange={value => { setQuestionType(value); setActiveSelect(null) }}
          />
        </div>
        <div className="question-field">
          <label>难度</label>
          <QuestionSelect
            value={difficulty}
            options={DIFFICULTIES.map(item => ({ value: item, label: item }))}
            open={activeSelect === 'difficulty'}
            onToggle={() => { setChapterDropdownOpen(false); setActiveSelect(current => current === 'difficulty' ? null : 'difficulty') }}
            onChange={value => { setDifficulty(value); setActiveSelect(null) }}
          />
        </div>
        <div className="question-field">
          <label>题目数量（1–10）</label>
          <input type="text" inputMode="numeric" value={count} onChange={event => setCount(event.target.value)} placeholder="请输入 1–10" />
        </div>
        <div className="question-config-footer">
          <span><BookOpen size={15} /> 当前学科有 {notes.length} 条个人笔记、{knowledge.length} 个知识点</span>
          <button className="question-generate-button" onClick={() => void generateQuestions()} disabled={loading}>
            {loading ? <RefreshCw size={17} className="question-spinning" /> : <Sparkles size={17} />}
            {loading ? '正在生成…' : '生成练习题'}
          </button>
        </div>
      </div>

      {error && <div className="question-error"><AlertCircle size={17} />{error}</div>}
      {sourceSummary && <p className="question-source-note">{sourceSummary}</p>}
      {loading && <div className="question-loading">正在检索个人资料并生成题目，请稍候……</div>}

      {questions.map((item, index) => (
        <article className="generated-question" key={`${index}-${item.title}`}>
          <div className="generated-question-header">
            <h2>{index + 1}. {item.title}</h2>
            <div className="question-tags"><span>{item.type}</span><span>{item.difficulty}</span></div>
          </div>
          <div className="generated-question-body"><MarkdownContent content={item.question} /></div>
          {item.knowledgePoints && item.knowledgePoints.length > 0 && <div className="question-knowledge-tags">考查知识点：{item.knowledgePoints.join('、')}</div>}
          <button className="question-save-mistake-button" disabled={savedQuestionIndexes.includes(index) || savingQuestionIndex === index} onClick={() => void addToMistakes(item, index)}>
            {savedQuestionIndexes.includes(index) ? <Check size={16} /> : <BookmarkPlus size={16} />}
            {savedQuestionIndexes.includes(index) ? '已加入错题集' : savingQuestionIndex === index ? '保存中…' : '加入错题集'}
          </button>
          <button className="question-reveal-button" onClick={() => setRevealed(current => ({ ...current, [index]: !current[index] }))}>
            {revealed[index] ? <EyeOff size={16} /> : <Eye size={16} />}
            {revealed[index] ? '隐藏答案与解析' : '查看参考答案与解析'}
          </button>
          {revealed[index] && (
            <div className="question-answer-area">
              <h3>参考答案</h3><MarkdownContent content={item.answer} />
              <h3>解题解析</h3><MarkdownContent content={item.explanation} />
              <h3>评分标准</h3><MarkdownContent content={item.gradingCriteria} />
            </div>
          )}
        </article>
      ))}
    </section>
  )
}
