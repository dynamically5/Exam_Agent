import MarkdownContent from './features/chat/MarkdownContent'
import { useEffect, useRef, useState } from 'react'
import {
  GraduationCap,
  Plus,
  BookOpen,
  NotebookPen,
  Settings,
  MessageSquare,
  Paperclip,
  ArrowUp,
  ChevronLeft,
  Sparkles,
  ChevronDown,
  Brain,
  PanelLeftClose,
  X,
  Pencil,
  Trash2,
  FileText,
  ClipboardList,
} from 'lucide-react'
import {
  createConversation,
  getConversations,
  getMessages,
  saveMessage,
  updateConversation,
  deleteConversation,
  type Conversation,
  type ChatMessage,
} from './database/chatStorage'
import { sendChatMessage } from './api/workerClient'
import { retrieveRelevantNotes } from './api/knowledgeRetrieval'
import { retrieveRelevantKnowledgePoints } from './api/knowledgePointRetrieval'
import { getWrongQuestions, getPracticeRecords } from './database/wrongQuestions'
import './App.css'
import KnowledgePage from './pages/KnowledgePage'
import NotesPage from './pages/NotesPage'
import ChaptersPage from './pages/ChaptersPage'
import QuestionPage from './pages/QuestionPage'
import MistakesPage from './pages/MistakesPage'

const subjects = [
  '自动识别',
  '高等数学',
  '线性代数',
  '概率论与数理统计',
  '数据结构',
  '计算机组成原理',
  '计算机网络',
  '操作系统',
]

const validPages = [
  'chat',
  'knowledge',
  'notes',
  'chapters',
  'questions',
  'mistakes',
  'settings',
]

type ResourceIntent = { knowledge: boolean; notes: boolean; mistakes: boolean }

function detectResourceIntent(message: string, history: Array<{ content: string }>): ResourceIntent {
  const recentContext = history.slice(-6).map(item => item.content).join(' ')
  const text = `${recentContext} ${message}`.toLowerCase()

  const mistakeSignals = /错题|错题本|做错|答错|错误记录|薄弱点|薄弱环节|掌握状态|未掌握|复习计划|复习安排|再次练习|我总是错|我经常错|错因|失分|历史练习|练习记录/.test(text)
  const noteSignals = /我的笔记|个人笔记|笔记库|笔记中|根据笔记|按照笔记|严格按照笔记|只根据笔记|我上传的笔记|笔记内容|笔记里/.test(text)
  const knowledgeSignals = /知识库|知识点清单|知识点库|知识点列表|根据知识点|按照知识点|知识点总结|知识点梳理|知识点出题|知识点生成|从知识点|我的知识点/.test(text)
    || /(?:什么是|是什么|解释|讲解|总结|梳理|出题|生成.{0,6}题|练习题|考点|知识点)/.test(message)

  // 三类资料独立路由；明确要求知识库/知识点清单时，必须检索知识点清单。
  return { knowledge: knowledgeSignals, notes: noteSignals, mistakes: mistakeSignals }
}

function App() {
  // 刷新后恢复当前页面
  const [activePage, setActivePage] = useState(() => {
    try {
      const savedPage = sessionStorage.getItem('exam-agent-active-page')

      return savedPage && validPages.includes(savedPage)
        ? savedPage
        : 'chat'
    } catch {
      return 'chat'
    }
  })

  // 刷新后恢复页面导航历史
  const [navigationHistory, setNavigationHistory] = useState<string[]>(() => {
    try {
      const savedHistory = sessionStorage.getItem(
        'exam-agent-navigation-history'
      )

      if (!savedHistory) return []

      const parsed = JSON.parse(savedHistory)

      if (!Array.isArray(parsed)) return []

      return parsed.filter(
        (page): page is string =>
          typeof page === 'string' && validPages.includes(page)
      )
    } catch {
      return []
    }
  })
  const [mistakesInternalBackAvailable, setMistakesInternalBackAvailable] = useState(false)
  const mistakesInternalBackRef = useRef<(() => boolean) | null>(null)
  const [targetKnowledgePoint, setTargetKnowledgePoint] = useState<{ id: string; subject: string } | null>(null)
  const [subject, setSubject] = useState('自动识别')
  type AnswerMode = 'strict_notes' | 'notes_expand' | 'free'
  const [answerMode, setAnswerMode] = useState<AnswerMode>(() => {
    try {
      const saved = localStorage.getItem('exam-agent-answer-mode')
      return saved === 'strict_notes' || saved === 'notes_expand' || saved === 'free' ? saved : 'free'
    } catch { return 'free' }
  })
  const [modeMenuOpen, setModeMenuOpen] = useState(false)
  const [subjectMenuOpen, setSubjectMenuOpen] = useState(false)
  const [modeMenuPosition, setModeMenuPosition] = useState<React.CSSProperties>({})
  const [subjectMenuPosition, setSubjectMenuPosition] = useState<React.CSSProperties>({})
  const modeTriggerRef = useRef<HTMLButtonElement | null>(null)
  const subjectTriggerRef = useRef<HTMLButtonElement | null>(null)

  // 根据触发按钮在视口中的位置计算菜单坐标：优先向下展开，
  // 下方空间不足时自动向上展开，并限制最大高度，保证四条边框完整可见。
  const calculateDropdownPosition = (
    trigger: HTMLButtonElement | null,
    desiredWidth: number,
    desiredHeight: number
  ): React.CSSProperties => {
    if (!trigger) return {}
    const rect = trigger.getBoundingClientRect()
    const margin = 12
    const gap = 8
    const width = Math.min(desiredWidth, window.innerWidth - margin * 2)
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin
    const spaceAbove = rect.top - gap - margin
    const openBelow = spaceBelow >= desiredHeight || (spaceBelow >= spaceAbove && spaceBelow >= 150)
    const availableSpace = openBelow ? spaceBelow : spaceAbove
    const maxHeight = Math.max(100, Math.min(desiredHeight, availableSpace))
    const top = openBelow ? rect.bottom + gap : rect.top - gap
    return {
      position: 'fixed',
      top,
      left,
      width,
      maxHeight,
      transform: openBelow ? 'none' : 'translateY(-100%)',
      boxSizing: 'border-box',
    }
  }
  const [input, setInput] = useState('')
  // 错题库会随每次聊天请求自动附带；筛选条件直接从用户自然语言中识别。

  useEffect(() => {
    try { localStorage.setItem('exam-agent-answer-mode', answerMode) } catch { /* ignore storage errors */ }
  }, [answerMode])

  const answerModes: { value: AnswerMode; label: string; description: string }[] = [
    { value: 'strict_notes', label: '严格按照笔记', description: '只使用个人笔记；没有命中就明确说明' },
    { value: 'notes_expand', label: '按照笔记并适当拓展', description: '以个人笔记为主，并标注 AI 拓展内容' },
    { value: 'free', label: '自由提问', description: '正常使用 AI 知识回答，笔记仅作辅助' },
  ]

  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConversationId, setActiveConversationId] =
    useState<string | null>(null)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [sidebarOpen, setSidebarOpen] = useState(
    () => window.matchMedia('(min-width: 901px)').matches
  )
  const [isLoading, setIsLoading] = useState(true)
  const [isSending, setIsSending] = useState(false)
  const [storageError, setStorageError] = useState('')

  // 自动保存当前页面和导航历史，刷新后可以恢复
  useEffect(() => {
    try {
      sessionStorage.setItem(
        'exam-agent-active-page',
        activePage
      )

      sessionStorage.setItem(
        'exam-agent-navigation-history',
        JSON.stringify(navigationHistory)
      )
    } catch (error) {
      console.error('保存页面状态失败：', error)
    }
  }, [activePage, navigationHistory])

  // 自动适应手机、平板和电脑屏幕
  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 901px)')

    const handleScreenChange = () => {
      setSidebarOpen(mediaQuery.matches)
    }

    mediaQuery.addEventListener('change', handleScreenChange)

    return () => {
      mediaQuery.removeEventListener('change', handleScreenChange)
    }
  }, [])

  // 页面启动时，读取浏览器中保存的对话
  useEffect(() => {
    let cancelled = false

    async function initialize() {
      try {
        const savedConversations = await getConversations()

        if (cancelled) return

        setConversations(savedConversations)

        if (savedConversations.length > 0) {
          setActiveConversationId(savedConversations[0].id)
          setSubject(savedConversations[0].subject)
        }
      } catch (error) {
        console.error('读取聊天记录失败：', error)
        if (!cancelled) {
          setStorageError('读取本地聊天记录失败，请检查浏览器存储权限。')
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void initialize()

    return () => {
      cancelled = true
    }
  }, [])

  // 切换对话时，读取对应的消息
  useEffect(() => {
    if (!activeConversationId) {
      setMessages([])
      return
    }

    let cancelled = false

    async function loadMessages() {
      try {
        const savedMessages = await getMessages(activeConversationId!)

        if (!cancelled) {
          setMessages(savedMessages)
        }
      } catch (error) {
        console.error('读取消息失败：', error)
        if (!cancelled) {
          setStorageError('读取对话内容失败。')
        }
      }
    }

    void loadMessages()

    return () => {
      cancelled = true
    }
  }, [activeConversationId])

  // 新建一个独立对话
  const newChat = async () => {
    // 先立即切回聊天页并关闭手机侧边栏，避免点击后看起来没有反应
    setNavigationHistory([])
    setActivePage('chat')
    if (window.innerWidth <= 900) {
      setSidebarOpen(false)
    }

    setActiveConversationId(null)
    setMessages([])
    setInput('')
    setStorageError('')

    try {
      const conversation = await createConversation(subject)

      setConversations((previous) => [
        conversation,
        ...previous,
      ])

      setActiveConversationId(conversation.id)
    } catch (error) {
      console.error('新建对话失败：', error)
      setStorageError('新建对话失败，请稍后重试。')
    }
  }

  // 打开历史对话
  const openConversation = (conversation: Conversation) => {
    setActiveConversationId(conversation.id)
    setSubject(conversation.subject)
    navigateToPage('chat')
    setInput('')
    setStorageError('')
  }

  // 保存用户消息，并请求 DeepSeek 生成回答
  const sendMessage = async () => {
    const content = input.trim()

    if (!content || isSending) return

    setIsSending(true)
    setStorageError('')

    try {
      let conversation = conversations.find(
        (item) => item.id === activeConversationId
      )
      let isNewConversation = false

      if (!activeConversationId || !conversation) {
        conversation = await createConversation(subject)
        isNewConversation = true
      }

      const userMessage: ChatMessage = {
        id: crypto.randomUUID(),
        conversationId: conversation.id,
        role: 'user',
        content,
        createdAt: Date.now(),
      }

      // 先保存用户消息，即使 AI 请求失败，问题也不会丢失
      await saveMessage(userMessage)

      setMessages((previous) =>
        isNewConversation ? [userMessage] : [...previous, userMessage]
      )
      setActiveConversationId(conversation.id)
      setInput('')

      // 第一条消息自动成为对话标题
      const title =
        conversation.title === '新对话'
          ? content.length > 24
            ? content.slice(0, 24) + '…'
            : content
          : conversation.title

      const updatedConversation = await updateConversation(
        conversation.id,
        { title, subject }
      )

      if (updatedConversation) {
        setConversations((previous) => [
          updatedConversation,
          ...previous.filter((item) => item.id !== updatedConversation.id),
        ])
      }

      // 取出本次对话最近 20 条消息，发送给 Worker
      const conversationHistory = await getMessages(conversation.id)
      const requestMessages = conversationHistory
        .slice(-20)
        .map(({ role, content }) => ({ role, content }))

      // Agent 先判断本轮问题需要哪类个人资料，再按需读取本地数据库。
      const resourceIntent = detectResourceIntent(content, requestMessages)
      const [knowledgePointContext, knowledgeContext] = await Promise.all([
        resourceIntent.knowledge
          ? retrieveRelevantKnowledgePoints(content, subject, 12)
          : Promise.resolve([]),
        resourceIntent.notes || answerMode !== 'free'
          ? retrieveRelevantNotes(content, subject, 5)
          : Promise.resolve([]),
      ])

      // 仅当本轮问题涉及错题、薄弱点、复习记录等内容时，才读取错题库：
      // 1) 全部错题只发送轻量目录；2) 根据用户自然语言筛选后，最多发送 10 道完整题目。
      // 这样模型始终知道错题库有哪些内容，但不会每轮重复发送整份题干/答案。
      let mistakeContext: Record<string, unknown> | undefined
      if (resourceIntent.mistakes) {
      const [allWrongQuestions, allPracticeRecords] = await Promise.all([
        getWrongQuestions(),
        getPracticeRecords(),
      ])
      const subjectQuestions = subject === '自动识别'
        ? allWrongQuestions
        : allWrongQuestions.filter(item => String(item.subject ?? '').trim() === subject)

      const numberMatch = content.match(/(?:最近|读取|查看|分析|复习|只看|选取|选出)?\s*(\d{1,3})\s*(?:道|题)/)
      const requestedCount = numberMatch ? Math.max(1, Math.min(30, Number(numberMatch[1]))) : 10
      const daysMatch = content.match(/(?:最近|近)\s*(\d{1,3})\s*天/)
      const monthsMatch = content.match(/(?:最近|近)\s*(\d{1,2})\s*个?月/)
      const cutoff = daysMatch
        ? Date.now() - Number(daysMatch[1]) * 86400000
        : monthsMatch
          ? Date.now() - Number(monthsMatch[1]) * 30 * 86400000
          : null
      const scopeTerms = Array.from(new Set(subjectQuestions.flatMap(item => [
        ...(Array.isArray(item.chapterPath) ? item.chapterPath : []),
        item.chapterName || '',
        item.title || '',
        ...(Array.isArray(item.knowledgePoints) ? item.knowledgePoints : []),
      ]).filter(Boolean)))
      const matchedScopeTerms = scopeTerms.filter(term => term.length >= 2 && content.includes(term))
      const masteryFilter = /未掌握|还没掌握|没掌握/.test(content)
        ? 'pending'
        : /复习中/.test(content)
          ? 'reviewing'
          : /已掌握|掌握了/.test(content)
            ? 'mastered'
            : null
      const chapterFiltered = subjectQuestions.filter(item => {
        const chapterText = [
          item.chapterName ?? '',
          ...(Array.isArray(item.chapterPath) ? item.chapterPath : []),
          item.title ?? '',
          ...(Array.isArray(item.knowledgePoints) ? item.knowledgePoints : []),
        ].join(' ')
        if (matchedScopeTerms.length && !matchedScopeTerms.some(term => chapterText.includes(term))) return false
        if (masteryFilter && (item.masteryStatus || 'pending') !== masteryFilter) return false
        if (cutoff !== null && Number(item.createdAt || 0) < cutoff) return false
        return true
      })
      const oldestRequested = /最早|从早到晚|最先加入/.test(content)
      const sortedQuestions = [...chapterFiltered].sort((a, b) =>
        oldestRequested ? a.createdAt - b.createdAt : b.createdAt - a.createdAt
      )
      const selectedQuestions = sortedQuestions.slice(0, requestedCount)
      const selectedIds = new Set(selectedQuestions.map(item => item.id))
      const selectedRecords = allPracticeRecords
        .filter(record => selectedIds.has(record.questionId))
        .slice(0, 50)

      const mistakeIndex = subjectQuestions.slice(0, 100).map(item => ({
        subject: item.subject,
        chapter: Array.isArray(item.chapterPath) && item.chapterPath.length
          ? item.chapterPath.join(' / ')
          : item.chapterName || '未归类章节',
        title: item.title || '未命名错题',
        knowledgePoints: (item.knowledgePoints || []).slice(0, 8),
        masteryStatus: item.masteryStatus || 'pending',
        createdAt: item.createdAt,
      }))
      const byChapter: Record<string, number> = {}
      const byKnowledge: Record<string, number> = {}
      for (const item of subjectQuestions) {
        const chapter = item.chapterPath?.join(' / ') || item.chapterName || '未归类章节'
        byChapter[chapter] = (byChapter[chapter] || 0) + 1
        for (const point of item.knowledgePoints || []) byKnowledge[point] = (byKnowledge[point] || 0) + 1
      }

      mistakeContext = {
        selectedSubject: subject,
        totalWrongQuestions: subjectQuestions.length,
        filteredWrongQuestions: chapterFiltered.length,
        requestedLimit: requestedCount,
        selectedCount: selectedQuestions.length,
        selectedChapterHint: content.match(/(?:章节|只看|关于|有关|筛选到|限定在)[：:「“]?([^，。；;\n]{2,30})/)?.[1]?.trim() || '全部章节',
        selectedTimeHint: daysMatch ? `最近${daysMatch[1]}天` : monthsMatch ? `最近${monthsMatch[1]}个月` : '不限时间',
        sortOrder: oldestRequested ? 'oldest' : 'newest',
        distribution: { byChapter, byKnowledge },
        index: mistakeIndex,
        questions: selectedQuestions.map(item => ({
          subject: item.subject,
          chapterName: item.chapterName,
          chapterPath: item.chapterPath,
          title: item.title,
          question: item.question,
          type: item.type,
          difficulty: item.difficulty,
          answer: item.answer,
          explanation: item.explanation,
          gradingCriteria: item.gradingCriteria,
          knowledgePoints: item.knowledgePoints,
          masteryStatus: item.masteryStatus,
          createdAt: item.createdAt,
          practice: selectedRecords.filter(record => record.questionId === item.id).slice(0, 5).map(record => ({
            score: record.score,
            judgment: record.judgment,
            gradingResult: record.gradingResult,
            createdAt: record.createdAt,
          })),
        })),
        practiceRecordCount: selectedRecords.length,
      }
      }

      const answer = await sendChatMessage(
        requestMessages, subject, knowledgeContext, answerMode, mistakeContext, knowledgePointContext
      )

      // 保存 AI 回答到本地数据库
      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        conversationId: conversation.id,
        role: 'assistant',
        content: answer,
        createdAt: Date.now(),
      }

      await saveMessage(assistantMessage)
      setMessages((previous) => [...previous, assistantMessage])
    } catch (error) {
      console.error('发送消息或获取 AI 回答失败：', error)
      setStorageError(
        error instanceof Error
          ? `发送失败：${error.message}`
          : '发送失败，请检查网络和 Worker 配置。'
      )
    } finally {
      setIsSending(false)
    }
  }

  // 修改当前对话的学科
  const handleSubjectChange = async (value: string) => {
    setSubject(value)

    if (!activeConversationId) return

    try {
      const updated = await updateConversation(
        activeConversationId,
        { subject: value }
      )

      if (updated) {
        setConversations((previous) =>
          previous.map((item) =>
            item.id === updated.id ? updated : item
          )
        )
      }
    } catch (error) {
      console.error('保存学科失败：', error)
      setStorageError('学科设置保存失败。')
    }
  }

  // 重命名历史对话
  const renameConversation = async (
    conversation: Conversation
  ) => {
    const newTitle = window.prompt(
      '请输入新的对话名称：',
      conversation.title
    )

    // 用户点击取消
    if (newTitle === null) return

    const title = newTitle.trim()

    if (!title) {
      window.alert('对话名称不能为空！')
      return
    }

    try {
      const updated = await updateConversation(
        conversation.id,
        { title }
      )

      if (updated) {
        setConversations((previous) =>
          previous.map((item) =>
            item.id === conversation.id ? updated : item
          )
        )
      }

      setStorageError('')
    } catch (error) {
      console.error('重命名失败：', error)
      setStorageError('对话重命名失败，请重试。')
    }
  }

  // 删除历史对话
  const removeConversation = async (
    conversation: Conversation
  ) => {
    const confirmed = window.confirm(
      `确定删除「${conversation.title}」吗？

这将同时删除该对话下的全部聊天消息，且无法恢复。`
    )

    if (!confirmed) return

    try {
      await deleteConversation(conversation.id)

      // 更新左侧历史对话列表
      const remaining = conversations.filter(
        (item) => item.id !== conversation.id
      )

      setConversations(remaining)
      setStorageError('')

      // 如果删除的是当前对话，自动切换
      if (activeConversationId === conversation.id) {
        const nextConversation = remaining[0]

        if (nextConversation) {
          setActiveConversationId(nextConversation.id)
          setSubject(nextConversation.subject)
        } else {
          setActiveConversationId(null)
          setMessages([])
        }

        setNavigationHistory([])
        setActivePage('chat')
        setInput('')
      }
    } catch (error) {
      console.error('删除对话失败：', error)
      setStorageError('删除对话失败，请重试。')
    }
  }

  const pageTitles: Record<string, string> = {
    notes: '笔记库',
    knowledge: '知识点清单',
    chapters: '章节管理',
    questions: '智能出题',
    mistakes: '错题本',
    settings: '设置',
  }

  // 手机端切换页面后自动关闭侧边栏；同时同步记录导航现场
  const navigateToPage = (page: string) => {
    if (page !== activePage) {
      const nextHistory = [...navigationHistory, activePage]

      // 先更新 React 状态
      setNavigationHistory(nextHistory)
      setActivePage(page)

      // 同步写入 sessionStorage，避免用户刚切页就刷新时丢失最新历史
      try {
        sessionStorage.setItem('exam-agent-active-page', page)
        sessionStorage.setItem(
          'exam-agent-navigation-history',
          JSON.stringify(nextHistory)
        )
      } catch (error) {
        console.error('保存页面导航记录失败：', error)
      }
    }

    if (window.innerWidth <= 900) {
      setSidebarOpen(false)
    }
  }

  // 优先处理错题本内部返回；否则按导航历史返回上一个功能页面
  const goBack = () => {
    if (activePage === 'mistakes' && mistakesInternalBackRef.current?.()) {
      return
    }

    if (navigationHistory.length === 0) return

    const nextPage = navigationHistory[navigationHistory.length - 1]
    const nextHistory = navigationHistory.slice(0, -1)

    // 不在状态更新函数内部调用另一个 setState，避免 React 重复执行 updater 时产生副作用
    setActivePage(nextPage)
    setNavigationHistory(nextHistory)

    // 同步持久化返回后的页面和剩余历史
    try {
      sessionStorage.setItem('exam-agent-active-page', nextPage)
      sessionStorage.setItem(
        'exam-agent-navigation-history',
        JSON.stringify(nextHistory)
      )
    } catch (error) {
      console.error('保存返回后的页面状态失败：', error)
    }
  }

  return (
    <div className="app-container">
      {sidebarOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="关闭导航菜单"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {sidebarOpen && (
        <aside className="sidebar">
          <div className="sidebar-header">
            <div className="brand">
              <div className="brand-icon">
                <GraduationCap size={23} />
              </div>
              <span>Exam-Agent</span>
            </div>

            <button
              className="icon-button sidebar-toggle"
              onClick={() => setSidebarOpen(false)}
              title="收起侧边栏"
            >
              <PanelLeftClose size={19} />
            </button>
          </div>

          <div className="sidebar-actions">
            <button className="new-chat-button" onClick={() => void newChat()}>
              <Plus size={18} />
              <span>新建对话</span>
            </button>

            <button
              className={`nav-button ${activePage === 'knowledge' ? 'active' : ''}`}
              onClick={() => navigateToPage('knowledge')}
            >
              <BookOpen size={19} />
              <span>知识点清单</span>
            </button>

            <button
              className={`nav-button ${activePage === 'chapters' ? 'active' : ''}`}
              onClick={() => navigateToPage('chapters')}
            >
              <BookOpen size={19} />
              <span>章节管理</span>
            </button>

            <button
              className={`nav-button ${activePage === 'notes' ? 'active' : ''}`}
              onClick={() => navigateToPage('notes')}
            >
              <FileText size={19} />
              <span>笔记库</span>
            </button>

            <button
              className={`nav-button ${activePage === 'questions' ? 'active' : ''}`}
              onClick={() => navigateToPage('questions')}
            >
              <ClipboardList size={19} />
              <span>智能出题</span>
            </button>

            <button
              className={`nav-button ${activePage === 'mistakes' ? 'active' : ''}`}
              onClick={() => navigateToPage('mistakes')}
            >
              <NotebookPen size={19} />
              <span>错题本</span>
            </button>
          </div>

          <div className="history-section">
            <div className="history-title">最近对话</div>

            {conversations.length === 0 ? (
              <div className="history-empty">
                暂时没有对话记录
              </div>
            ) : (

              conversations.map((conversation) => (
                <div
                  className={`history-entry ${activeConversationId === conversation.id ? 'active' : ''
                    }`}
                  key={conversation.id}
                >
                  <button
                    className="history-item"
                    onClick={() => openConversation(conversation)}
                    title={conversation.title}
                  >
                    <MessageSquare size={16} />
                    <span>{conversation.title}</span>
                  </button>

                  <div className="history-actions">
                    <button
                      className="history-action-button"
                      onClick={() => void renameConversation(conversation)}
                      title="重命名"
                    >
                      <Pencil size={14} />
                    </button>

                    <button
                      className="history-action-button delete-action"
                      onClick={() => void removeConversation(conversation)}
                      title="删除对话"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))

            )}
          </div>

          <div className="sidebar-bottom">
            <button
              className={`nav-button ${activePage === 'settings' ? 'active' : ''}`}
              onClick={() => navigateToPage('settings')}
            >
              <Settings size={19} />
              <span>设置</span>
            </button>

            <div className="user-profile">
              <div className="avatar">E</div>
              <div className="user-info">
                <span>我的学习空间</span>
                <small>个人考研助手</small>
              </div>
            </div>
          </div>
        </aside>
      )}

      <main className="main-area">
        <header className="topbar">
          {activePage !== 'chat' && (
            <button
              className="icon-button"
              onClick={() => {
                setActivePage('chat')
                setNavigationHistory([])
                try {
                  sessionStorage.setItem('exam-agent-active-page', 'chat')
                  sessionStorage.setItem('exam-agent-navigation-history', '[]')
                } catch (error) {
                  console.error('保存主界面状态失败：', error)
                }
              }}
              title="返回主界面"
            >
              <X size={19} />
            </button>
          )}

          {activePage !== 'chat' && (navigationHistory.length > 0 || (activePage === 'mistakes' && mistakesInternalBackAvailable)) && (
            <button
              className="back-page-button"
              onClick={goBack}
              title="返回跳转前的页面"
              aria-label="返回跳转前的页面"
            >
              <ChevronLeft size={22} />
            </button>
          )}

          <div className="topbar-title">
            {activePage === 'chat'
              ? 'AI 学习助手'
              : pageTitles[activePage]}
          </div>

          <div className="topbar-right">
            <span className="status-dot" />
            <span>个人知识库</span>
          </div>
        </header>

        <div className="page-stage" style={{ display: activePage === 'chat' ? 'flex' : 'none' }}>
          <section className="chat-page">
            {isLoading ? (
              <div className="welcome-area">
                正在读取本地聊天记录……
              </div>
            ) : messages.length === 0 ? (
              <div className="welcome-area">
                <div className="welcome-icon">
                  <GraduationCap size={34} />
                </div>

                <div className="welcome-title">
                  今天想学习什么？
                </div>

                <p className="welcome-description">
                  你好，欢迎使用 Exam-Agent。
                  <br />
                  让我们一起高效准备研究生入学考试。
                </p>

                <div className="suggestion-list">
                  <button
                    onClick={() =>
                      setInput('帮我总结高等数学中的极限知识点')
                    }
                  >
                    <BookOpen size={18} />
                    <span>帮我总结一个知识点</span>
                  </button>

                  <button
                    onClick={() =>
                      setInput('请根据我的知识库生成练习题')
                    }
                  >
                    <Sparkles size={18} />
                    <span>根据知识库生成练习题</span>
                  </button>

                  <button
                    onClick={() => setInput('请分析我当前学科的错题本，找出主要薄弱知识点，并推荐一道最值得复习的错题。')}
                  >
                    <NotebookPen size={18} />
                    <span>复习我的错题</span>
                  </button>
                </div>

              </div>
            ) : (
              <div className="message-area">
                {messages.map((message) => (
                  <div
                    className={`message-row ${message.role}`}
                    key={message.id}
                  >
                    <div className="message-avatar">
                      {message.role === 'user' ? '我' : 'AI'}
                    </div>
                    <div className="message-content">
                      <MarkdownContent content={message.content} />
                    </div>
                  </div>
                ))}

                {isSending && (
                  <div className="demo-notice">
                    <Sparkles size={16} />
                    Exam-Agent 正在思考，请稍候……
                  </div>
                )}

                {!isSending && (
                  <div className="demo-notice">
                    <Sparkles size={16} />
                    聊天记录已保存在当前浏览器，AI 回答由 DeepSeek 提供。
                  </div>
                )}
              </div>
            )}

            <div className="composer-wrapper">
              <div className="composer">
                <div className="composer-toolbar">
                  <div className="mode-select-wrap">
                    <button ref={modeTriggerRef} className="mode-select" type="button" onClick={() => { const next = !modeMenuOpen; if (next) setModeMenuPosition(calculateDropdownPosition(modeTriggerRef.current, 300, 210)); setModeMenuOpen(next); setSubjectMenuOpen(false) }} aria-expanded={modeMenuOpen}>
                      <Brain size={17} />
                      <span>{answerModes.find(item => item.value === answerMode)?.label}</span>
                      <ChevronDown size={15} />
                    </button>
                    {modeMenuOpen && (
                      <div className="mode-menu" style={modeMenuPosition}>
                        {answerModes.map(item => (
                          <button key={item.value} type="button" className={`mode-option ${answerMode === item.value ? 'active' : ''}`} onClick={() => { setAnswerMode(item.value); setModeMenuOpen(false) }}>
                            <span className="mode-option-title">{item.label}</span>
                            <span className="mode-option-description">{item.description}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="subject-select-wrap">
                    <button
                      ref={subjectTriggerRef}
                      className="subject-select"
                      type="button"
                      title="选择当前学习学科"
                      aria-expanded={subjectMenuOpen}
                      onClick={() => { const next = !subjectMenuOpen; if (next) setSubjectMenuPosition(calculateDropdownPosition(subjectTriggerRef.current, 360, 210)); setSubjectMenuOpen(next); setModeMenuOpen(false) }}
                    >
                      <GraduationCap size={16} />
                      <span>{subject}</span>
                      <ChevronDown size={14} />
                    </button>
                    {subjectMenuOpen && (
                      <div className="subject-menu" style={subjectMenuPosition}>
                        {subjects.map(item => (
                          <button
                            key={item}
                            type="button"
                            className={`subject-option ${subject === item ? 'active' : ''}`}
                            onClick={() => { void handleSubjectChange(item); setSubjectMenuOpen(false) }}
                          >
                            <span>{item}</span>
                            {subject === item && <span className="subject-option-check">✓</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <textarea
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault()
                      void sendMessage()
                    }
                  }}
                  placeholder="向 Exam-Agent 提问，开始你的学习……"
                  rows={2}
                />

                <div className="composer-bottom">
                  <button
                    className="attach-button"
                    onClick={() => navigateToPage('notes')}
                  >
                    <Paperclip size={18} />
                    <span>上传笔记</span>
                  </button>

                  <button
                    className="send-button"
                    onClick={() => void sendMessage()}
                    disabled={!input.trim() || isSending}
                    title="发送消息"
                  >
                    <ArrowUp size={20} />
                  </button>
                </div>
              </div>

              {storageError && (
                <div className="composer-hint">
                  {storageError}
                </div>
              )}

              <div className="composer-hint">
                AI 回答由 DeepSeek 提供；聊天记录保存在当前浏览器。
              </div>
            </div>
          </section>
        </div>
        <div className="page-stage" style={{ display: activePage === 'knowledge' ? 'flex' : 'none' }}>
          <KnowledgePage targetKnowledgePoint={targetKnowledgePoint} onTargetHandled={() => setTargetKnowledgePoint(null)} />
        </div>
        <div className="page-stage" style={{ display: activePage === 'notes' ? 'flex' : 'none' }}>
          <NotesPage />
        </div>
        <div className="page-stage" style={{ display: activePage === 'chapters' ? 'flex' : 'none' }}>
          <ChaptersPage />
        </div>
        <div className="page-stage" style={{ display: activePage === 'questions' ? 'flex' : 'none' }}>
          <QuestionPage />
        </div>
        <div className="page-stage" style={{ display: activePage === 'mistakes' ? 'flex' : 'none' }}>
          <MistakesPage
            onNavigateToKnowledge={(point) => { setTargetKnowledgePoint(point); navigateToPage('knowledge') }}
            onRegisterBackHandler={(handler) => {
              mistakesInternalBackRef.current = handler
              setMistakesInternalBackAvailable(Boolean(handler))
            }}
          />
        </div>
        <div className="page-stage" style={{ display: activePage === 'settings' ? 'flex' : 'none' }}>
          <section className="placeholder-page">
            <div className="placeholder-icon"><Settings size={30} /></div>
            <h2>{pageTitles.settings}</h2>
            <p>这个功能模块将在后续开发阶段完善。</p>
            <button onClick={() => navigateToPage('chat')}>返回聊天</button>
          </section>
        </div>
      </main>
    </div>
  )
}

export default App
