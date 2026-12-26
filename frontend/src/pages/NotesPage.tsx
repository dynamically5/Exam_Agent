import { useEffect, useState, type ChangeEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Folder } from 'lucide-react'
import {
  Upload,
  FileImage,
  ScanText,
  Save,
  Trash2,
  Search,
  RefreshCw,
  X,
  Eye,
  Pencil,
  ArrowLeft,
} from 'lucide-react'

import { recognizeNoteImage } from '../api/ocrClient'
import { structureNoteText } from '../api/noteStructureClient'
import { cleanOcrText } from '../utils/cleanOcrText'
import MarkdownContent from '../features/chat/MarkdownContent'
import {
  createNote,
  getNotes,
  deleteNote,
  updateNote,
} from '../database/notes'
import type { StudyNote, StudyChapter, KnowledgePoint } from '../database/db'
import { getChapters } from '../database/chapters'
import { getKnowledgeBySubject } from '../database/knowledge'
import { getKnowledgeIdsByNote, linkNoteToKnowledge, unlinkNoteFromKnowledge } from '../database/relations'

const subjects = [
  '高等数学',
  '线性代数',
  '概率论与数理统计',
  '数据结构',
  '计算机组成原理',
  '计算机网络',
  '操作系统',
]


type ChapterTreeNode = StudyChapter & { children: ChapterTreeNode[] }

function buildNoteChapterTree(rows: StudyChapter[]): ChapterTreeNode[] {
  const map = new Map(rows.map(row => [row.id, { ...row, children: [] as ChapterTreeNode[] }]))
  const roots: ChapterTreeNode[] = []
  for (const node of map.values()) {
    const parent = node.parentId ? map.get(node.parentId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const sort = (nodes: ChapterTreeNode[]) => {
    nodes.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    nodes.forEach(node => sort(node.children))
  }
  sort(roots)
  return roots
}

function NoteStyledSelect({ value, options, onChange, placeholder }: {
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const selected = options.find(option => option.value === value)
  return (
    <div className="question-custom-select note-custom-select">
      <button type="button" className={`question-select-trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(current => !current)}>
        <span>{selected?.label ?? placeholder ?? '请选择'}</span><ChevronDown size={16} />
      </button>
      {open && <div className="question-select-menu" role="listbox">
        {options.map(option => <button type="button" role="option" aria-selected={option.value === value}
          className={`question-select-option ${option.value === value ? 'selected' : ''}`}
          key={option.value} onClick={() => { onChange(option.value); setOpen(false) }}>{option.label}</button>)}
      </div>}
    </div>
  )
}

function NoteChapterTreeSelect({ chapters, value, onChange }: {
  chapters: StudyChapter[]
  value: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const tree = buildNoteChapterTree(chapters)
  const selected = chapters.find(chapter => chapter.id === value)
  const renderNodes = (nodes: ChapterTreeNode[], depth = 0): ReactNode =>
    nodes.map(node => (
      <div key={node.id}>
        <div className="note-chapter-tree-row" style={{ paddingLeft: 8 + depth * 19 }}>
          <button type="button" className="note-chapter-tree-toggle"
            disabled={!node.children.length}
            onClick={() => setExpanded(current => {
              const next = new Set(current)
              if (next.has(node.id)) next.delete(node.id); else next.add(node.id)
              return next
            })}>
            {node.children.length ? (expanded.has(node.id) ? <ChevronDown size={14}/> : <ChevronRight size={14}/>) : <span className="note-chapter-tree-spacer"/>}
          </button>
          <button type="button" role="option" aria-selected={value === node.id}
            className={`note-chapter-tree-option ${value === node.id ? 'selected' : ''}`}
            onClick={() => { onChange(node.id); setOpen(false) }}>
            <Folder size={14}/><span>{node.name}</span>
          </button>
        </div>
        {node.children.length > 0 && expanded.has(node.id) && renderNodes(node.children, depth + 1)}
      </div>
    ))
  return (
    <div className="question-custom-select note-custom-select note-chapter-tree-select">
      <button type="button" className={`question-select-trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="tree" aria-expanded={open} onClick={() => setOpen(current => !current)}>
        <span>{selected?.name ?? '暂不归类'}</span><ChevronDown size={16}/>
      </button>
      {open && <div className="question-select-menu note-chapter-tree-menu" role="tree">
        <button type="button" className={`question-select-option ${!value ? 'selected' : ''}`}
          onClick={() => { onChange(''); setOpen(false) }}>暂不归类</button>
        {tree.length ? renderNodes(tree) : <div className="question-select-empty">当前学科暂无章节</div>}
      </div>}
    </div>
  )
}

export default function NotesPage() {
  const [notes, setNotes] = useState<StudyNote[]>([])
  const [subject, setSubject] = useState('高等数学')
  const [title, setTitle] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [ocrText, setOcrText] = useState('')
  const [correctedText, setCorrectedText] = useState('')
  const [keyword, setKeyword] = useState('')

  const [isRecognizing, setIsRecognizing] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const [activeNote, setActiveNote] = useState<StudyNote | null>(null)
  const [isEditingNote, setIsEditingNote] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editSubject, setEditSubject] = useState('高等数学')
  const [editContent, setEditContent] = useState('')
  const [editError, setEditError] = useState('')
  const [editMessage, setEditMessage] = useState('')
  const [isUpdatingNote, setIsUpdatingNote] = useState(false)
  const [detailImageUrl, setDetailImageUrl] = useState('')
  const [allChapters, setAllChapters] = useState<StudyChapter[]>([])
  const [uploadChapters, setUploadChapters] = useState<StudyChapter[]>([])
  const [uploadChapterId, setUploadChapterId] = useState('')
  const [editChapters, setEditChapters] = useState<StudyChapter[]>([])
  const [editKnowledge, setEditKnowledge] = useState<KnowledgePoint[]>([])
  const [editChapterId, setEditChapterId] = useState('')
  const [editKnowledgeIds, setEditKnowledgeIds] = useState<string[]>([])
  const [editStatus, setEditStatus] = useState<'pending' | 'reviewed'>('reviewed')

  const loadNotes = async () => {
    try {
      const [savedNotes, savedChapters] = await Promise.all([getNotes(), getChapters()])
      setNotes(savedNotes)
      setAllChapters(savedChapters)
    } catch (err) {
      console.error('读取笔记失败：', err)
      setError('读取笔记失败，请检查浏览器存储权限。')
    }
  }

  useEffect(() => {
    void loadNotes()
  }, [])

  useEffect(() => {
    let cancelled = false
    void getChapters(subject).then(rows => {
      if (!cancelled) setUploadChapters(rows)
    }).catch(err => console.error('读取上传章节失败：', err))
    return () => { cancelled = true }
  }, [subject])

  useEffect(() => {
    if (!isEditingNote || !activeNote) return
    let cancelled = false
    Promise.all([
      getChapters(editSubject),
      getKnowledgeBySubject(editSubject),
      getKnowledgeIdsByNote(activeNote.id),
    ]).then(([chapterRows, knowledgeRows, linkedIds]) => {
      if (cancelled) return
      setEditChapters(chapterRows)
      setEditKnowledge(knowledgeRows)
      setEditChapterId(activeNote.subject === editSubject ? (activeNote.chapterId ?? '') : '')
      setEditKnowledgeIds(activeNote.subject === editSubject ? linkedIds.filter(id => knowledgeRows.some(point => point.id === id)) : [])
    }).catch(err => {
      console.error('读取笔记分类信息失败：', err)
      if (!cancelled) setEditError('读取章节或知识点失败，请重试。')
    })
    return () => { cancelled = true }
  }, [isEditingNote, activeNote?.id, editSubject])

  useEffect(() => {
    if (!file) {
      setPreviewUrl('')
      return
    }

    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(() => {
    if (!activeNote?.imageBlob) {
      setDetailImageUrl('')
      return
    }

    const url = URL.createObjectURL(activeNote.imageBlob)
    setDetailImageUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [activeNote])

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFile = event.target.files?.[0]
    if (!selectedFile) return

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(selectedFile.type)) {
      setError('目前只支持 JPG、PNG 和 WebP 图片。')
      event.target.value = ''
      return
    }

    if (selectedFile.size > 10 * 1024 * 1024) {
      setError('图片不能超过 10 MiB。')
      event.target.value = ''
      return
    }

    setFile(selectedFile)
    setOcrText('')
    setCorrectedText('')
    setError('')
    setMessage('')
  }

  // OCR 识别并自动进行 AI 结构化整理
  const handleRecognize = async () => {
    if (!file) {
      setError('请先选择一张笔记图片。')
      return
    }

    setIsRecognizing(true)
    setError('')
    setMessage('正在识别图片，请稍候……')

    try {
      const result = await recognizeNoteImage(file)
      setOcrText(result.text)
      setCorrectedText(cleanOcrText(result.text))
      setMessage('OCR 已完成，AI 正在整理笔记结构和数学公式……')

      try {
        const structuredText = await structureNoteText(result.text, subject)
        setCorrectedText(structuredText)
        setMessage(
          `识别与整理完成，共识别 ${result.pageCount} 页。请检查标记为“待人工确认”的内容，并校对笔记。`
        )
      } catch (structureError) {
        console.error('AI 笔记整理失败：', structureError)
        setMessage(
          `OCR 已完成，共识别 ${result.pageCount} 页，但 AI 整理失败。已保留原始识别结果，你仍然可以手动校对并保存。`
        )
        setError(
          structureError instanceof Error
            ? structureError.message
            : 'AI 整理失败，请手动校对 OCR 结果。'
        )
      }
    } catch (err) {
      console.error('OCR 识别失败：', err)
      setError(err instanceof Error ? err.message : 'OCR 识别失败，请稍后重试。')
      setMessage('')
    } finally {
      setIsRecognizing(false)
    }
  }

  const handleSave = async () => {
    if (!file) {
      setError('请先选择笔记图片。')
      return
    }
    if (!correctedText.trim()) {
      setError('识别文本不能为空，请先完成 OCR 识别。')
      return
    }

    setIsSaving(true)
    setError('')
    try {
      await createNote({
        title: title.trim() || file.name.replace(/\.[^.]+$/, ''),
        subject,
        knowledgeTags: [],
        imageBlob: file,
        ocrText,
        correctedText: correctedText.trim(),
        status: 'reviewed',
        chapterId: uploadChapterId || undefined,
      })

      setTitle('')
      setUploadChapterId('')
      setFile(null)
      setOcrText('')
      setCorrectedText('')
      setMessage('笔记已保存到本地笔记库。')
      await loadNotes()
    } catch (err) {
      console.error('保存笔记失败：', err)
      setError('保存笔记失败，请检查浏览器存储空间。')
    } finally {
      setIsSaving(false)
    }
  }

  const openNote = (note: StudyNote) => {
    setActiveNote(note)
    setIsEditingNote(false)
    setEditTitle(note.title)
    setEditSubject(note.subject)
    setEditContent(note.correctedText)
    setEditChapterId(note.chapterId ?? '')
    setEditStatus(note.status)
    setEditError('')
    setEditMessage('')
  }

  const startEditingNote = () => {
    if (!activeNote) return
    setEditTitle(activeNote.title)
    setEditSubject(activeNote.subject)
    setEditContent(activeNote.correctedText)
    setEditChapterId(activeNote.chapterId ?? '')
    setEditStatus(activeNote.status)
    setEditError('')
    setEditMessage('')
    setIsEditingNote(true)
  }

  const cancelEditingNote = () => {
    if (!activeNote) return
    setEditTitle(activeNote.title)
    setEditSubject(activeNote.subject)
    setEditContent(activeNote.correctedText)
    setEditChapterId(activeNote.chapterId ?? '')
    setEditStatus(activeNote.status)
    setEditError('')
    setEditMessage('')
    setIsEditingNote(false)
  }

  const handleUpdateNote = async () => {
    if (!activeNote) return
    if (!editTitle.trim()) {
      setEditError('笔记标题不能为空。')
      return
    }
    if (!editContent.trim()) {
      setEditError('笔记正文不能为空。')
      return
    }

    setIsUpdatingNote(true)
    setEditError('')
    setEditMessage('')
    try {
      const updated = await updateNote(activeNote.id, {
        title: editTitle.trim(),
        subject: editSubject,
        correctedText: editContent.trim(),
        chapterId: editChapterId || undefined,
        status: editStatus,
      })

      if (!updated) {
        setEditError('没有找到这条笔记，可能已被删除。')
        return
      }

      const previousIds = await getKnowledgeIdsByNote(activeNote.id)
      const nextIds = editKnowledgeIds.filter(id => editKnowledge.some(point => point.id === id))
      await Promise.all([
        ...previousIds.filter(id => !nextIds.includes(id)).map(id => unlinkNoteFromKnowledge(activeNote.id, id)),
        ...nextIds.filter(id => !previousIds.includes(id)).map(id => linkNoteToKnowledge(activeNote.id, id)),
      ])

      setActiveNote(updated)
      setEditTitle(updated.title)
      setEditSubject(updated.subject)
      setEditContent(updated.correctedText)
      setIsEditingNote(false)
      setEditMessage('笔记修改已保存。')
      await loadNotes()
    } catch (err) {
      console.error('更新笔记失败：', err)
      setEditError('保存修改失败，请稍后重试。')
    } finally {
      setIsUpdatingNote(false)
    }
  }

  const handleDelete = async (note: StudyNote) => {
    const confirmed = window.confirm(`确定删除笔记「${note.title}」吗？此操作无法恢复。`)
    if (!confirmed) return

    try {
      await deleteNote(note.id)
      if (activeNote?.id === note.id) setActiveNote(null)
      await loadNotes()
      setMessage('笔记已删除。')
      setError('')
    } catch (err) {
      console.error('删除笔记失败：', err)
      setError('删除笔记失败，请重试。')
    }
  }

  const filteredNotes = notes.filter((note) => {
    const query = keyword.trim().toLowerCase()
    if (!query) return true
    return (
      note.title.toLowerCase().includes(query) ||
      note.subject.toLowerCase().includes(query) ||
      note.correctedText.toLowerCase().includes(query)
    )
  })

  return (
    <section className="notes-page">
      <div className="notes-header">
        <div>
          <h2>我的笔记库</h2>
          <p>上传手写笔记，识别文字并校对后保存；已保存的笔记也可以随时阅读和编辑。</p>
        </div>
        <div className="notes-count">共 {notes.length} 条笔记</div>
      </div>

      <div className="notes-workspace">
        <div className="note-upload-panel">
          <h3><Upload size={18} />上传手写笔记</h3>

          <div className="note-form-field">
            <label>笔记标题</label>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：极限的定义与性质"
            />
          </div>

          <div className="note-form-field">
            <label>所属学科</label>
            <select value={subject} onChange={(event) => setSubject(event.target.value)}>
              {subjects.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>

          <div className="note-form-field">
            <label>所属章节</label>
            <select value={uploadChapterId} onChange={(event) => setUploadChapterId(event.target.value)}>
              <option value="">暂不归类</option>
              {uploadChapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
            </select>
          </div>

          <label className="note-file-picker">
            <FileImage size={24} />
            <span>{file ? file.name : '点击选择笔记图片'}</span>
            <small>支持 JPG、PNG、WebP，最大 10 MiB</small>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
            />
          </label>

          {previewUrl && (
            <div className="note-image-preview">
              <div className="note-preview-title">
                <span>图片预览</span>
                <button className="note-small-button" onClick={() => setFile(null)} title="移除图片">
                  <X size={16} />
                </button>
              </div>
              <img src={previewUrl} alt="笔记图片预览" />
            </div>
          )}

          <button
            className="note-primary-button"
            onClick={() => void handleRecognize()}
            disabled={!file || isRecognizing}
          >
            {isRecognizing ? <RefreshCw size={17} className="note-spinning" /> : <ScanText size={17} />}
            {isRecognizing ? '正在识别……' : '开始 OCR 识别'}
          </button>

          {message && <div className="note-success">{message}</div>}
          {error && <div className="note-error">{error}</div>}
        </div>

        <div className="note-editor-panel">
          <div className="note-editor-heading">
            <h3>识别结果与人工校对</h3>
            <span>下方预览会将 Markdown 和数学公式渲染成可阅读形式。</span>
          </div>

          <div className="note-form-field note-textarea-field">
            <label>OCR 原始识别结果</label>
            <textarea
              value={ocrText}
              readOnly
              placeholder="识别完成后，这里会显示 OCR 原始结果。"
            />
          </div>

          <div className="note-form-field note-textarea-field">
            <label>校对后的笔记内容（Markdown / LaTeX）</label>
            <textarea
              value={correctedText}
              onChange={(event) => setCorrectedText(event.target.value)}
              placeholder="你可以在这里修正错别字、公式和排版……"
            />
          </div>

          <div className="note-live-preview">
            <div className="note-live-preview-heading">阅读预览</div>
            {correctedText.trim()
              ? <div className="note-markdown"><MarkdownContent content={correctedText} /></div>
              : <p className="note-preview-empty">完成识别后，这里会显示排版后的笔记预览。</p>}
          </div>

          <button
            className="note-primary-button"
            onClick={() => void handleSave()}
            disabled={!file || !correctedText.trim() || isSaving}
          >
            <Save size={17} />
            {isSaving ? '正在保存……' : '确认并保存笔记'}
          </button>
        </div>
      </div>

      <div className="notes-list-section">
        <div className="notes-list-heading">
          <div>
            <h3>已保存的笔记</h3>
            <p>点击笔记卡片即可打开阅读，也可以进入编辑模式。</p>
          </div>
          <div className="notes-search">
            <Search size={17} />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索笔记标题、学科或内容"
            />
          </div>
        </div>

        {filteredNotes.length === 0 ? (
          <div className="notes-empty">暂时没有找到笔记。上传一张手写笔记图片，开始建立自己的知识库吧。</div>
        ) : (
          <div className="notes-list">
            {filteredNotes.map((note) => (
              <article className="note-card note-card-clickable" key={note.id}>
                <div className="note-card-main">
                  <div className="note-card-icon"><FileImage size={20} /></div>
                  <div className="note-card-content">
                    <button
                      className="note-card-title-button"
                      onClick={() => openNote(note)}
                    >
                      {note.title}
                    </button>
                    <div className="note-card-meta">
                      <span>{note.subject}</span>
                      <span>{new Date(note.updatedAt).toLocaleString()}</span>
                    </div>
                    <div className="note-card-preview">
                      <MarkdownContent content={note.correctedText.slice(0, 500)} />
                    </div>
                  </div>
                </div>
                <div className="note-card-actions">
                  <button
                    className="note-open-button"
                    onClick={(event) => {
                      event.stopPropagation()
                      openNote(note)
                    }}
                    title="打开笔记"
                  >
                    <Eye size={16} /><span>打开</span>
                  </button>
                  <button
                    className="note-delete-button"
                    onClick={(event) => {
                      event.stopPropagation()
                      void handleDelete(note)
                    }}
                    title="删除笔记"
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {activeNote && (
        <div
          className="note-detail-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setActiveNote(null)
          }}
        >
          <section
            className="note-detail-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="note-detail-title"
          >
            <header className="note-detail-header">
              <div className="note-detail-header-title">
                <span className="note-detail-eyebrow">我的笔记库 / 笔记详情</span>
                <h2 id="note-detail-title">{isEditingNote ? '编辑笔记' : activeNote.title}</h2>
                <span className="note-detail-subtitle">
                  {isEditingNote ? '修改标题、学科和正文，保存后会更新本地笔记。' : `${activeNote.subject} · 更新于 ${new Date(activeNote.updatedAt).toLocaleString()}`}
                </span>
              </div>
              <button className="note-detail-close" onClick={() => setActiveNote(null)} title="关闭" aria-label="关闭笔记详情">
                <X size={20} />
              </button>
            </header>

            {isEditingNote ? (
              <div className="note-detail-edit">
                <div className="note-edit-fields">
                  <div className="note-form-field">
                    <label>笔记标题</label>
                    <input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} />
                  </div>
                  <div className="note-form-field">
                    <label>所属学科</label>
                    <NoteStyledSelect value={editSubject} options={subjects.map(item => ({ value: item, label: item }))} onChange={setEditSubject} />
                  </div>
                  <div className="note-form-field">
                    <label>所属章节</label>
                    <NoteChapterTreeSelect chapters={editChapters} value={editChapterId} onChange={setEditChapterId} />
                  </div>
                  <div className="note-form-field">
                    <label>校对状态</label>
                    <NoteStyledSelect value={editStatus} options={[
                      { value: 'pending', label: '待校对' },
                      { value: 'reviewed', label: '已校对' },
                    ]} onChange={value => setEditStatus(value as 'pending' | 'reviewed')} />
                  </div>
                </div>

                <div className="note-knowledge-link-panel">
                  <div className="note-knowledge-link-heading">
                    <strong>关联知识点</strong>
                    <span>可多选；只显示当前学科的知识点</span>
                  </div>
                  {editKnowledge.length === 0 ? (
                    <p className="note-knowledge-empty">当前学科还没有知识点，可以先到「知识点清单」中创建。</p>
                  ) : (
                    <div className="note-knowledge-options">
                      {editKnowledge.map(point => (
                        <label key={point.id} className="note-knowledge-option">
                          <input
                            type="checkbox"
                            checked={editKnowledgeIds.includes(point.id)}
                            onChange={(event) => setEditKnowledgeIds(current => event.target.checked ? [...current, point.id] : current.filter(id => id !== point.id))}
                          />
                          <span>{point.title}</span>
                          <small>{editChapters.find(chapter => chapter.id === point.chapterId)?.name ?? '未归类'}</small>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="note-edit-columns">
                  <div className="note-edit-source">
                    <label>编辑正文（Markdown / LaTeX）</label>
                    <textarea
                      value={editContent}
                      onChange={(event) => setEditContent(event.target.value)}
                      spellCheck={false}
                    />
                  </div>
                  <div className="note-edit-preview">
                    <label>实时阅读预览</label>
                    <div className="note-markdown">
                      <MarkdownContent content={editContent} />
                    </div>
                  </div>
                </div>

                {editError && <div className="note-error">{editError}</div>}
                {editMessage && <div className="note-success">{editMessage}</div>}

                <div className="note-detail-footer">
                  <button className="note-secondary-button" onClick={cancelEditingNote} disabled={isUpdatingNote}>
                    取消
                  </button>
                  <button className="note-primary-button note-detail-save" onClick={() => void handleUpdateNote()} disabled={isUpdatingNote}>
                    <Save size={16} />{isUpdatingNote ? '正在保存……' : '保存修改'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="note-detail-body">
                  {editMessage && <div className="note-success">{editMessage}</div>}
                  <div className="note-detail-meta">
                    <span>{activeNote.subject}</span>
                    <span>{allChapters.find(chapter => chapter.id === activeNote.chapterId)?.name ?? (activeNote.chapterId ? '章节已设置' : '暂未归类')}</span>
                    <span>{activeNote.status === 'reviewed' ? '已校对' : '待校对'}</span>
                  </div>
                  <div className="note-detail-content note-markdown">
                    <MarkdownContent content={activeNote.correctedText} />
                  </div>

                  {detailImageUrl && (
                    <details className="note-original-image">
                      <summary>查看原始手写图片</summary>
                      <img src={detailImageUrl} alt={`${activeNote.title} 原始手写笔记`} />
                    </details>
                  )}

                  <details className="note-original-ocr">
                    <summary>查看 OCR 原始识别文本</summary>
                    <pre>{activeNote.ocrText || '没有保存 OCR 原始文本。'}</pre>
                  </details>
                </div>

                <footer className="note-detail-footer">
                  <button className="note-secondary-button" onClick={() => setActiveNote(null)}>
                    <ArrowLeft size={16} />返回笔记列表
                  </button>
                  <button className="note-primary-button note-detail-save" onClick={startEditingNote}>
                    <Pencil size={16} />编辑笔记
                  </button>
                </footer>
              </>
            )}
          </section>
        </div>
      )}
    </section>
  )
}
