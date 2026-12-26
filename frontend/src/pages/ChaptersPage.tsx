import { useCallback, useEffect, useMemo, useState } from 'react'
import { BookOpen, ChevronDown, ChevronRight, Folder, FolderPlus, Pencil, Plus, Trash2, ArrowUp, ArrowDown, FileText, MoveRight, ChevronLeft, X, RefreshCw, GripVertical } from 'lucide-react'
import { createChapter, deleteChapter, getChapters, updateChapter } from '../database/chapters'
import { getKnowledgeBySubject, updateKnowledgePoint } from '../database/knowledge'
import { getNotesBySubject, updateNote } from '../database/notes'
import { getNoteIdsByKnowledge } from '../database/relations'
import MarkdownContent from '../components/MarkdownContent'
import type { KnowledgePoint, StudyChapter, StudyNote } from '../database/db'

const subjects = ['高等数学', '线性代数', '概率论与数理统计', '数据结构', '计算机组成原理', '计算机网络', '操作系统']
type ChapterNode = StudyChapter & { children: ChapterNode[] }

function buildTree(rows: StudyChapter[]): ChapterNode[] {
  const map = new Map(rows.map(row => [row.id, { ...row, children: [] as ChapterNode[] }]))
  const roots: ChapterNode[] = []
  for (const node of map.values()) {
    const parent = node.parentId ? map.get(node.parentId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const sort = (nodes: ChapterNode[]) => {
    nodes.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    nodes.forEach(node => sort(node.children))
  }
  sort(roots)
  return roots
}
const messageOf = (err: unknown, fallback: string) => err instanceof Error ? err.message : fallback

export default function ChaptersPage() {
  const [subject, setSubject] = useState(subjects[0])
  const [chapters, setChapters] = useState<StudyChapter[]>([])
  const [points, setPoints] = useState<KnowledgePoint[]>([])
  const [notes, setNotes] = useState<StudyNote[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null)
  const [sourceNoteIds, setSourceNoteIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [savingMove, setSavingMove] = useState(false)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  const [rootDragOver, setRootDragOver] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialogMode, setDialogMode] = useState<'create' | 'rename' | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [chapterName, setChapterName] = useState('')
  const [parentId, setParentId] = useState('')
  const [pointMoveTarget, setPointMoveTarget] = useState('')
  const [noteMoveTargets, setNoteMoveTargets] = useState<Record<string, string>>({})

  const refresh = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [c, p, n] = await Promise.all([getChapters(subject), getKnowledgeBySubject(subject), getNotesBySubject(subject)])
      setChapters(c); setPoints(p); setNotes(n)
      setExpanded(old => { const next = new Set(old); c.filter(x => !x.parentId).forEach(x => next.add(x.id)); return next })
      setSelectedId(old => old && c.some(x => x.id === old) ? old : null)
      setSelectedPointId(old => old && p.some(x => x.id === old) ? old : null)
    } catch (err) { setError(messageOf(err, '读取章节、知识点或笔记失败。')) }
    finally { setLoading(false) }
  }, [subject])
  useEffect(() => { void refresh() }, [refresh])

  const tree = useMemo(() => buildTree(chapters), [chapters])
  const selected = chapters.find(x => x.id === selectedId) ?? null
  const selectedPoint = points.find(x => x.id === selectedPointId) ?? null
  const chapterMap = useMemo(() => new Map(chapters.map(x => [x.id, x.name])), [chapters])
  const chapterPoints = selected ? points.filter(x => x.chapterId === selected.id) : []
  const chapterNotes = selected ? notes.filter(x => x.chapterId === selected.id) : []
  const sourceNotes = notes.filter(x => sourceNoteIds.includes(x.id))

  useEffect(() => {
    let cancelled = false
    async function loadSources() {
      if (!selectedPoint) { setSourceNoteIds([]); return }
      setDetailLoading(true)
      try {
        const ids = await getNoteIdsByKnowledge(selectedPoint.id)
        if (!cancelled) setSourceNoteIds(Array.from(new Set([...ids, ...(selectedPoint.sourceNoteIds ?? [])])))
      } catch (err) { if (!cancelled) setError(messageOf(err, '读取来源笔记失败。')) }
      finally { if (!cancelled) setDetailLoading(false) }
    }
    void loadSources()
    return () => { cancelled = true }
  }, [selectedPoint])

  const openCreate = (parent?: StudyChapter | null) => {
    setDialogMode('create'); setEditingId(null); setChapterName(''); setParentId(parent?.id ?? ''); setError('')
  }
  const openRename = (row: StudyChapter) => {
    setDialogMode('rename'); setEditingId(row.id); setChapterName(row.name); setParentId(row.parentId ?? ''); setError('')
  }
  const closeDialog = () => { setDialogMode(null); setEditingId(null); setChapterName(''); setParentId('') }

  const saveDialog = async () => {
    const name = chapterName.trim()
    if (!name) { setError('请填写章节名称。'); return }
    try {
      if (dialogMode === 'create') {
        const made = await createChapter({ subject, name, parentId: parentId || null })
        setSelectedId(made.id); setSelectedPointId(null)
        if (made.parentId) setExpanded(old => new Set(old).add(made.parentId!))
      } else if (dialogMode === 'rename' && editingId) {
        await updateChapter(editingId, { name, parentId: parentId || null }); setSelectedId(editingId)
      }
      closeDialog(); setNotice(dialogMode === 'create' ? '章节已创建。' : '章节已更新。'); await refresh()
    } catch (err) { setError(messageOf(err, '保存章节失败。')) }
  }

  const remove = async (row: StudyChapter) => {
    if (!window.confirm(`确定删除章节「${row.name}」吗？章节必须为空才能删除，里面的笔记和知识点不会被自动删除。`)) return
    try {
      await deleteChapter(row.id)
      if (selectedId === row.id) { setSelectedId(null); setSelectedPointId(null) }
      setNotice('章节已删除。'); await refresh()
    } catch (err) { setError(messageOf(err, '删除章节失败。')) }
  }

  const reorder = async (row: StudyChapter, direction: -1 | 1) => {
    const siblings = chapters.filter(x => x.parentId === row.parentId).sort((a, b) => a.order - b.order)
    const index = siblings.findIndex(x => x.id === row.id), target = siblings[index + direction]
    if (!target) return
    try {
      await Promise.all([updateChapter(row.id, { order: target.order }), updateChapter(target.id, { order: row.order })])
      await refresh()
    } catch (err) { setError(messageOf(err, '调整顺序失败。')) }
  }

  // 拖到某个文件夹上：将其设为父章节；拖到顶层投放区：移回顶层。
  // 同级排序仍由原有的上下移动按钮负责。
  const moveChapterByDrag = async (chapterId: string, nextParentId: string | null) => {
    const moving = chapters.find(item => item.id === chapterId)
    if (!moving) return
    if (moving.parentId === nextParentId) { setNotice('该章节已经处于这个层级。'); return }
    if (nextParentId === chapterId) return
    if (nextParentId) {
      let cursor = chapters.find(item => item.id === nextParentId)
      while (cursor) {
        if (cursor.id === chapterId) {
          setError('不能将章节移动到自己的子章节中。')
          return
        }
        cursor = cursor.parentId ? chapters.find(item => item.id === cursor!.parentId) : undefined
      }
    }
    const siblings = chapters.filter(item => item.parentId === nextParentId && item.id !== chapterId)
    const nextOrder = siblings.reduce((max, item) => Math.max(max, item.order), -1) + 1
    setSavingMove(true); setError(''); setNotice('')
    try {
      await updateChapter(chapterId, { parentId: nextParentId, order: nextOrder })
      if (nextParentId) setExpanded(old => new Set(old).add(nextParentId))
      setNotice(nextParentId ? `已将「${moving.name}」移动到「${chapters.find(item => item.id === nextParentId)?.name ?? '目标章节'}」下。` : `已将「${moving.name}」移回顶层。`)
      await refresh()
    } catch (err) {
      setError(messageOf(err, '调整章节层级失败。'))
    } finally {
      setSavingMove(false); setDraggingId(null); setDragOverId(null); setRootDragOver(false)
    }
  }

  const movePoint = async () => {
    if (!selectedPoint) return
    if ((selectedPoint.chapterId ?? '') === pointMoveTarget) { setNotice('该知识点已经属于所选章节。'); return }
    setSavingMove(true); setError('')
    try {
      await updateKnowledgePoint(selectedPoint.id, { chapterId: pointMoveTarget || undefined })
      setNotice('知识点所属章节已调整。'); setSelectedPointId(null); await refresh()
    } catch (err) { setError(messageOf(err, '移动知识点失败。')) }
    finally { setSavingMove(false) }
  }

  const moveNote = async (note: StudyNote) => {
    const target = noteMoveTargets[note.id] ?? note.chapterId ?? ''
    if (target === (note.chapterId ?? '')) { setNotice('该笔记已经属于所选章节。'); return }
    setSavingMove(true); setError('')
    try {
      await updateNote(note.id, { chapterId: target || undefined })
      setNotice(`笔记「${note.title}」已移动。`); await refresh()
    } catch (err) { setError(messageOf(err, '移动笔记失败。')) }
    finally { setSavingMove(false) }
  }

  const renderNodes = (nodes: ChapterNode[], depth = 0): React.ReactNode => nodes.map((node, index) => {
    const isOpen = expanded.has(node.id), isSelected = selectedId === node.id
    return <div className="chapter-tree-node" key={node.id}>
      <div className={`chapter-tree-row ${isSelected ? 'selected' : ''} ${dragOverId === node.id ? 'chapter-drop-target' : ''} ${draggingId === node.id ? 'chapter-dragging' : ''}`} style={{ paddingLeft: 10 + depth * 22 }}
        onDragOver={e => { if (draggingId && draggingId !== node.id) { e.preventDefault(); setDragOverId(node.id) } }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOverId(old => old === node.id ? null : old) }}
        onDrop={e => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain') || draggingId; setDragOverId(null); if (id) void moveChapterByDrag(id, node.id) }}>
        <button className="chapter-drag-handle" title="拖动到其他文件夹以调整父子层级" aria-label={`拖动章节 ${node.name}`} draggable={!savingMove}
          onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.id); setDraggingId(node.id) }}
          onDragEnd={() => { setDraggingId(null); setDragOverId(null); setRootDragOver(false) }}><GripVertical size={15} /></button>
        <button className="chapter-tree-expand" aria-label={isOpen ? '折叠章节' : '展开章节'} onClick={() => setExpanded(old => {
          const next = new Set(old); next.has(node.id) ? next.delete(node.id) : next.add(node.id); return next
        })}>
          {node.children.length ? (isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />) : <span className="chapter-tree-spacer" />}
        </button>
        <button className="chapter-tree-select" onClick={() => { setSelectedId(node.id); setSelectedPointId(null) }}>
          <Folder size={16} /><span>{node.name}</span>{node.children.length > 0 && <small>{node.children.length}</small>}
        </button>
        <div className="chapter-row-actions">
          <button title="添加子章节" onClick={() => openCreate(node)}><Plus size={14} /></button>
          <button title="编辑章节" onClick={() => openRename(node)}><Pencil size={14} /></button>
          <button title="上移" disabled={index === 0} onClick={() => void reorder(node, -1)}><ArrowUp size={14} /></button>
          <button title="下移" disabled={index === nodes.length - 1} onClick={() => void reorder(node, 1)}><ArrowDown size={14} /></button>
          <button title="删除章节" className="chapter-danger-action" onClick={() => void remove(node)}><Trash2 size={14} /></button>
        </div>
      </div>
      {isOpen && node.children.length > 0 && <div className="chapter-tree-children">{renderNodes(node.children, depth + 1)}</div>}
    </div>
  })

  const renderNote = (note: StudyNote, isSource = false) => <article className="chapter-content-row" key={`${isSource ? 'source-' : ''}${note.id}`}>
    <div className="chapter-content-row-main"><FileText size={16} /><div>
      <strong>{note.title}</strong>
      <small>{isSource ? '知识点来源笔记' : (note.status === 'reviewed' ? '已校对' : '待校对')}
        {note.chapterId ? ` · ${chapterMap.get(note.chapterId) ?? '章节未找到'}` : ' · 未归入章节'}</small>
      {isSource && <details className="chapter-source-note-text"><summary>查看笔记正文</summary>
        <pre>{note.correctedText || note.ocrText || '这份笔记暂时没有可显示的文字内容。'}</pre></details>}
    </div></div>
    {!isSource && <div className="chapter-move-control">
      <select aria-label={`移动笔记 ${note.title}`} value={noteMoveTargets[note.id] ?? note.chapterId ?? ''}
        onChange={e => setNoteMoveTargets(old => ({ ...old, [note.id]: e.target.value }))}>
        <option value="">未归入章节</option>{chapters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button disabled={savingMove} onClick={() => void moveNote(note)}>移动</button>
    </div>}
  </article>

  return <section className="chapters-page">
    <div className="chapters-header">
      <div><div className="chapters-eyebrow"><BookOpen size={15} /> 我的知识结构</div>
        <h1>章节管理</h1><p>按章节整理知识点和个人笔记，并查看知识点的来源。</p></div>
      <div className="chapter-header-actions">
        <button className="chapter-secondary-button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={15} /> 刷新</button>
        <button className="chapter-primary-button" onClick={() => openCreate(null)}><Plus size={16} /> 新建章节</button>
      </div>
    </div>

    <div className="chapter-subject-tabs" role="tablist" aria-label="选择学科">
      {subjects.map(item => <button key={item} className={subject === item ? 'active' : ''}
        onClick={() => { setSubject(item); setSelectedId(null); setSelectedPointId(null); setNotice(''); setError('') }}>{item}</button>)}
    </div>
    {notice && <div className="chapter-notice">{notice}</div>}
    {error && !dialogMode && <div className="chapter-error">{error}</div>}

    <div className="chapters-workspace">
      <div className="chapter-list-panel">
        <div className="chapter-panel-heading"><div><strong>{subject}</strong><span>{chapters.length} 个章节</span></div>
          <button title="新建顶层章节" onClick={() => openCreate(null)}><FolderPlus size={17} /></button></div>
        <div className={`chapter-root-dropzone ${rootDragOver ? 'active' : ''}`} onDragOver={e => { if (draggingId) { e.preventDefault(); setRootDragOver(true) } }}
          onDragLeave={() => setRootDragOver(false)} onDrop={e => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain') || draggingId; setRootDragOver(false); if (id) void moveChapterByDrag(id, null) }}>
          将章节拖到这里，可移回顶层
        </div>
        {loading ? <div className="chapter-empty">正在读取章节……</div> : tree.length === 0 ?
          <div className="chapter-empty"><Folder size={27} /><strong>还没有章节</strong><span>从创建第一个章节开始整理你的知识结构。</span>
            <button onClick={() => openCreate(null)}><Plus size={15} /> 创建章节</button></div> :
          <div className="chapter-tree">{renderNodes(tree)}</div>}
      </div>

      <div className="chapter-detail-panel">
        {!selected ? <div className="chapter-detail-empty"><div className="chapter-detail-icon"><BookOpen size={22} /></div>
          <strong>选择一个章节</strong><span>查看本章节的知识点和笔记，或使用左侧目录创建和整理章节。</span></div> : <>
          <div className="chapter-detail-top"><div className="chapter-detail-icon"><Folder size={22} /></div>
            <div className="chapter-detail-title"><span>当前章节</span><h2>{selected.name}</h2><small>{subject}</small></div>
            <button className="chapter-secondary-button" onClick={() => openRename(selected)}><Pencil size={14} /> 编辑</button></div>

          <div className="chapter-detail-stats">
            <div><strong>{chapters.filter(x => x.parentId === selected.id).length}</strong><span>个子章节</span></div>
            <div><strong>{chapterPoints.length}</strong><span>个知识点</span></div>
            <div><strong>{chapterNotes.length}</strong><span>份本章笔记</span></div>
            <div><strong>{selected.order + 1}</strong><span>同级排序</span></div>
          </div>

          {selectedPoint ? <section className="chapter-point-detail">
            <div className="chapter-section-heading"><div><span>知识点详情</span><h3>{selectedPoint.title}</h3></div>
              <button className="chapter-close-detail" title="返回章节内容" onClick={() => setSelectedPointId(null)}><ChevronLeft size={16} /></button></div>
            <div className="chapter-point-body">{selectedPoint.content ? <MarkdownContent content={selectedPoint.content} /> : <p className="chapter-muted">暂未填写知识点内容。</p>}</div>
            {!!selectedPoint.tags.length && <div className="chapter-point-tags">{selectedPoint.tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
            <div className="chapter-move-point"><label>所属章节<select value={pointMoveTarget}
              onChange={e => setPointMoveTarget(e.target.value)}><option value="">未归入章节</option>
              {chapters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <button disabled={savingMove} onClick={() => void movePoint()}><MoveRight size={14} /> {savingMove ? '正在移动…' : '调整所属章节'}</button></div>
            <div className="chapter-related-notes"><div className="chapter-section-heading"><h4>来源笔记</h4><span>{sourceNotes.length} 份</span></div>
              {detailLoading ? <p className="chapter-muted">正在读取来源笔记…</p> : sourceNotes.length === 0 ?
                <p className="chapter-muted">该知识点暂未关联来源笔记。</p> : sourceNotes.map(n => renderNote(n, true))}</div>
          </section> : <>
            <section className="chapter-content-section"><div className="chapter-section-heading"><div><h3>本章知识点</h3><span>{chapterPoints.length} 项</span></div></div>
              {chapterPoints.length === 0 ? <p className="chapter-muted">本章节还没有知识点。可到「知识点清单」新增，或从已校对笔记提取后归入本章。</p> :
                <div className="chapter-content-list">{chapterPoints.map(point => <button key={point.id} className="chapter-content-row chapter-point-row"
                  onClick={() => { setSelectedPointId(point.id); setPointMoveTarget(point.chapterId ?? ''); setSourceNoteIds([]) }}>
                  <div className="chapter-content-row-main"><BookOpen size={16} /><div><strong>{point.title}</strong>
                    <small>{point.tags.slice(0, 4).join(' · ') || '暂无标签'}</small></div></div><ChevronRight size={16} /></button>)}</div>}
            </section>
            <section className="chapter-content-section"><div className="chapter-section-heading"><div><h3>本章笔记</h3><span>{chapterNotes.length} 份</span></div></div>
              {chapterNotes.length === 0 ? <p className="chapter-muted">本章节还没有直接归属的笔记。可在笔记库设置章节，或在这里移动其他章节的笔记。</p> :
                <div className="chapter-content-list">{chapterNotes.map(n => renderNote(n))}</div>}
            </section>
          </>}
          <div className="chapter-detail-actions"><button onClick={() => openCreate(selected)}><Plus size={15} /> 添加子章节</button>
            <button onClick={() => openRename(selected)}><Pencil size={15} /> 修改名称或上级章节</button></div>
        </>}
      </div>
    </div>

    {dialogMode && <div className="chapter-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog() }}>
      <div className="chapter-modal" role="dialog" aria-modal="true"><div className="chapter-modal-heading">
        <strong>{dialogMode === 'create' ? '新建章节' : '编辑章节'}</strong><button type="button" onClick={closeDialog} aria-label="关闭章节编辑窗口" title="关闭"><X size={18} /></button></div>
        <label className="chapter-field"><span>章节名称</span><input autoFocus value={chapterName} onChange={e => setChapterName(e.target.value)}
          placeholder="例如：第一章 函数与极限" onKeyDown={e => { if (e.key === 'Enter') void saveDialog() }} /></label>
        <label className="chapter-field"><span>上级章节</span><select value={parentId} onChange={e => setParentId(e.target.value)}>
          <option value="">作为顶层章节</option>{chapters.filter(x => x.id !== editingId).filter(item => {
            if (!editingId) return true
            let current = item.parentId
            while (current) { if (current === editingId) return false; current = chapters.find(x => x.id === current)?.parentId ?? null }
            return true
          }).sort((a, b) => a.order - b.order).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {error && <div className="chapter-error">{error}</div>}
        <div className="chapter-modal-actions"><button className="chapter-cancel-button" onClick={closeDialog}>取消</button>
          <button className="chapter-primary-button" onClick={() => void saveDialog()}>保存</button></div>
      </div></div>}
  </section>
}
