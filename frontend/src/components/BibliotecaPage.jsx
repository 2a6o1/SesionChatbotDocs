import { useState, useEffect, useRef } from 'react'
import gatImg from '../assets/gat.png'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

// ─── Document Viewer Drawer ──────────────────────────────────────────────────
function DocumentViewer({ docId, docName, highlightQuery, onClose }) {
  const [docData, setDocData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState('text') // 'text' | 'file'
  const [fileAvailable, setFileAvailable] = useState(false)
  const contentRef = useRef(null)

  useEffect(() => {
    if (!docId) return
    setLoading(true)
    setDocData(null)

    fetch(`${API}/api/documents/${docId}/content`)
      .then(r => r.json())
      .then(data => {
        setDocData(data)
        // Check if file is available
        fetch(`${API}/api/documents/${docId}/file`, { method: 'HEAD' })
          .then(r => setFileAvailable(r.ok))
          .catch(() => setFileAvailable(false))
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [docId])

  // Highlight matching text
  const highlightText = (text) => {
    if (!highlightQuery || !text) return text
    const words = highlightQuery
      .split(/\s+/)
      .filter(w => w.length >= 3)
      .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (!words.length) return text
    const regex = new RegExp(`(${words.join('|')})`, 'gi')
    return text.replace(regex, '<mark class="search-highlight">$1</mark>')
  }

  const fileUrl = `${API}/api/documents/${docId}/file`
  const isImage = docName && /\.(png|jpe?g|webp|gif)$/i.test(docName)
  const isPdf = docName && /\.pdf$/i.test(docName)

  return (
    <div className="fixed inset-0 z-50 flex" style={{ backdropFilter: 'blur(4px)', background: 'rgba(0,0,0,0.6)' }}>
      {/* Click-away overlay */}
      <div className="flex-1" onClick={onClose} />

      {/* Drawer panel */}
      <div className="w-full max-w-2xl flex flex-col bg-[#1a2840] border-l border-[#a2d6f9]/30 shadow-2xl animate-in slide-in-from-right duration-300">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-[#a2d6f9]/20 bg-[#eef5fb] backdrop-blur-md shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-2xl shrink-0">
              {isImage ? '🖼️' : isPdf ? '📄' : '📝'}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-black truncate">{docName}</h2>
              <p className="text-[10px] text-black/50">Documento fuente</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/* View mode toggle */}
            <div className="flex bg-[#eef5fb] rounded-lg p-0.5 border border-[#a2d6f9]/30 text-xs">
              <button
                onClick={() => setViewMode('text')}
                className={`px-3 py-1.5 rounded-md font-bold transition-all ${viewMode === 'text' ? 'bg-[#072ac8] text-black shadow' : 'text-black/60 hover:text-black'}`}
              >
                📝 Texto
              </button>
              {fileAvailable && (
                <button
                  onClick={() => setViewMode('file')}
                  className={`px-3 py-1.5 rounded-md font-bold transition-all ${viewMode === 'file' ? 'bg-[#1e96fc] text-[#ffffff] shadow' : 'text-black/60 hover:text-black'}`}
                >
                  {isImage ? '🖼️' : '📄'} Archivo
                </button>
              )}
            </div>
            {fileAvailable && (
              <a
                href={fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-[#1e96fc]/10 border border-[#1e96fc]/30 text-[#1e96fc] text-xs font-bold hover:bg-[#1e96fc]/20 transition-all"
                title="Abrir en nueva pestaña"
              >
                ↗ Abrir
              </a>
            )}
            <button onClick={onClose} className="w-8 h-8 rounded-lg bg-[#ffc600]/10 border border-[#ffc600]/30 text-[#ffc600] hover:bg-[#ffc600]/20 flex items-center justify-center font-bold transition-all">
              ✕
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          {loading && (
            <div className="flex-1 flex items-center justify-center gap-3">
              <div className="w-8 h-8 border-2 border-[#1e96fc]/20 border-t-[#1e96fc] rounded-full animate-spin" />
              <span className="text-black/60 text-sm">Cargando documento...</span>
            </div>
          )}

          {!loading && docData && viewMode === 'text' && (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6" ref={contentRef}>
              {/* Query context badge */}
              {highlightQuery && (
                <div className="flex items-center gap-2 bg-[#1e96fc]/10 border border-[#1e96fc]/20 rounded-lg px-3 py-2">
                  <span className="text-[#1e96fc] text-xs">🔍</span>
                  <span className="text-xs text-black/60">Términos resaltados: </span>
                  <span className="text-xs text-[#1e96fc] font-bold">"{highlightQuery}"</span>
                </div>
              )}

              {/* Full extracted text */}
              {docData.content_text && (
                <div className="bg-[#eef5fb] rounded-xl border border-[#a2d6f9]/20 overflow-hidden">
                  <div className="px-4 py-2.5 bg-[#eef5fb] border-b border-[#a2d6f9]/20">
                    <h3 className="text-xs font-bold text-black uppercase tracking-wider">📄 Texto Extraído</h3>
                  </div>
                  <div
                    className="p-4 text-black/80 text-sm leading-relaxed whitespace-pre-wrap font-mono text-xs"
                    dangerouslySetInnerHTML={{ __html: highlightText(docData.content_text) }}
                  />
                </div>
              )}

              {/* LLM Sections */}
              {docData.sections?.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-bold text-black/60 uppercase tracking-wider px-1">🤖 Análisis por Secciones</h3>
                  {docData.sections.map(sec => (
                    <div key={sec.id} className="bg-[#eef5fb] rounded-xl border border-[#a2d6f9]/20 overflow-hidden">
                      {sec.heading && (
                        <div className="px-4 py-2.5 bg-[#072ac8]/10 border-b border-[#a2d6f9]/20">
                          <h4 className="text-xs font-bold text-black">{sec.heading}</h4>
                        </div>
                      )}
                      <div className="p-4">
                        <p
                          className="text-black/70 text-xs leading-relaxed"
                          dangerouslySetInnerHTML={{ __html: highlightText(sec.content) }}
                        />
                        {sec.ideas?.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {sec.ideas.map(idea => (
                              <span key={idea.id} className="text-[9px] bg-[#1e96fc]/10 text-[#1e96fc] border border-[#1e96fc]/20 px-2 py-0.5 rounded-full">
                                {idea.main_idea?.substring(0, 40)}
                                {idea.main_idea?.length > 40 ? '...' : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!loading && docData && viewMode === 'file' && fileAvailable && (
            <div className="flex-1 min-h-0">
              {isImage ? (
                <div className="flex-1 flex items-center justify-center p-6 overflow-auto">
                  <img src={fileUrl} alt={docName} className="max-w-full max-h-full rounded-xl shadow-2xl border border-[#a2d6f9]/20" />
                </div>
              ) : (
                <iframe
                  src={fileUrl}
                  className="w-full h-full border-0"
                  title={docName}
                />
              )}
            </div>
          )}
        </div>
      </div>

      <style>{`
        mark.search-highlight {
          background: rgba(30, 150, 252, 0.35);
          color: #000000;
          border-radius: 2px;
          padding: 0 2px;
        }
      `}</style>
    </div>
  )
}

// ─── Main BibliotecaPage ─────────────────────────────────────────────────────
export default function BibliotecaPage({ documents, onJumpToNode }) {
  const [files, setFiles] = useState([])
  const [syncing, setSyncing] = useState(false)
  const [loadingFiles, setLoadingFiles] = useState(true)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [chatHistory, setChatHistory] = useState([])
  const [viewer, setViewer] = useState(null) // { docId, docName, highlightQuery }
  const chatEndRef = useRef(null)

  useEffect(() => {
    fetchLibraryStatus()
  }, [])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [chatHistory, searching])

  const fetchLibraryStatus = async () => {
    try {
      const res = await fetch(`${API}/api/library/status`)
      const data = await res.json()
      setFiles(data)
    } catch (e) {
      console.error(e)
    } finally {
      setLoadingFiles(false)
    }
  }

  const handleSync = async () => {
    setSyncing(true)
    try {
      const res = await fetch(`${API}/api/library/sync`, { method: 'POST' })
      await res.json()
      fetchLibraryStatus()
    } catch (e) {
      alert("Error sincronizando: " + e.message)
    } finally {
      setSyncing(false)
    }
  }

  const handleSearch = async (e) => {
    if (e) e.preventDefault()
    if (!query.trim() || searching) return

    const userMsg = { role: 'user', content: query }
    setChatHistory(prev => [...prev, userMsg])
    const currentQuery = query
    setQuery('')
    setSearching(true)

    try {
      const res = await fetch(`${API}/api/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: currentQuery })
      })
      const data = await res.json()
      const aiMsg = {
        role: 'assistant',
        content: data.answer,
        citations: data.citations || [],
        query: currentQuery
      }
      setChatHistory(prev => [...prev, aiMsg])
    } catch (e) {
      setChatHistory(prev => [...prev, { role: 'assistant', content: "Error: " + e.message }])
    } finally {
      setSearching(false)
    }
  }

  const openViewer = (docId, docName, highlightQuery) => {
    setViewer({ docId, docName, highlightQuery })
  }

  return (
    <>
      {viewer && (
        <DocumentViewer
          docId={viewer.docId}
          docName={viewer.docName}
          highlightQuery={viewer.highlightQuery}
          onClose={() => setViewer(null)}
        />
      )}

      <div className="flex h-[calc(100vh-140px)] gap-6 animate-in fade-in duration-500">
        {/* Sidebar: Recursos (1/4) */}
        <aside className="w-1/4 flex flex-col gap-4 bg-[#eef5fb] rounded-2xl border border-[#a2d6f9]/20 overflow-hidden backdrop-blur-sm">
          <div className="p-4 border-b border-[#a2d6f9]/20 bg-[#eef5fb] flex items-center justify-between">
            <h3 className="font-bold text-black flex items-center gap-2">
              📂 Recursos
            </h3>
            <button
              onClick={handleSync}
              disabled={syncing}
              className="text-[10px] bg-[#1e96fc] text-[#ffffff] px-2 py-1 rounded font-bold hover:scale-105 active:scale-95 transition-all disabled:opacity-50"
            >
              {syncing ? '...' : 'Sincronizar'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-4">
            {documents.length === 0 && !loadingFiles && (
              <p className="text-xs text-black/40 italic text-center py-10">No hay documentos procesados.</p>
            )}

            {documents.map(doc => (
              <div
                key={doc.id}
                className="bg-[#eef5fb] rounded-xl border border-[#a2d6f9]/20 p-3 hover:border-[#1e96fc]/40 transition-all group cursor-pointer"
                onClick={() => openViewer(doc.id, doc.filename, '')}
              >
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-lg">{doc.filename?.match(/\.(png|jpe?g|webp)$/i) ? '🖼️' : doc.filename?.endsWith('.pdf') ? '📄' : '📝'}</span>
                  <h4 className="text-xs font-bold text-black truncate flex-1" title={doc.filename}>{doc.filename}</h4>
                  <span className="text-[8px] text-[#1e96fc]/50 group-hover:text-[#1e96fc] transition-colors">Ver →</span>
                </div>

                {/* Mini analysis */}
                <div className="space-y-2">
                  {doc.sections?.slice(0, 1).map(sec => (
                    <p key={sec.id} className="text-[10px] text-black/70 line-clamp-2 italic">
                      {sec.content}
                    </p>
                  ))}
                  <div className="flex flex-wrap gap-1">
                    {doc.sections?.[0]?.ideas?.slice(0, 3).map(idea => (
                      <span key={idea.id} className="text-[8px] bg-[#072ac8]/30 text-[#1e96fc] px-1.5 py-0.5 rounded border border-[#1e96fc]/10">
                        {idea.main_idea?.substring(0, 30)}...
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Main: Chat Interaction (3/4) */}
        <main className="flex-1 flex flex-col bg-[#eef5fb] rounded-2xl border border-[#a2d6f9]/20 overflow-hidden relative">
          <div className="absolute top-0 left-0 right-0 p-4 border-b border-[#a2d6f9]/10 bg-[#eef5fb] z-10 backdrop-blur-md">
            <h2 className="text-center font-bold text-black uppercase tracking-widest text-sm">Asistente de Consulta Inteligente</h2>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar p-6 pt-20 space-y-6">
            {chatHistory.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-center space-y-4">
                <div className="w-20 h-20 bg-[#1e96fc]/10 rounded-full flex items-center justify-center animate-bounce overflow-hidden">
                  <img src={gatImg} alt="Asistente Bot" className="w-full h-full object-contain p-2" />
                </div>
                <h3 className="text-xl font-bold text-black">Hola, soy tu Biblioteca Inteligente</h3>
                <p className="text-black/40 max-w-sm">Hazme cualquier pregunta sobre tus documentos a la izquierda. Analizaré todo el contexto para responderte.</p>
              </div>
            )}

            {chatHistory.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} animate-in slide-in-from-bottom-2 duration-300`}>
                <div className={`max-w-[85%] rounded-2xl p-4 ${
                  msg.role === 'user'
                    ? 'bg-[#1e96fc] text-white shadow-lg'
                    : 'bg-white border border-[#a2d6f9]/30 text-black shadow-2xl relative overflow-hidden'
                }`}>
                  {msg.role === 'assistant' && <div className="absolute top-0 right-0 p-2 text-[#1e96fc]/10 text-2xl font-serif">"</div>}
                  <div className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</div>

                  {/* Citations with open-document buttons */}
                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-[#a2d6f9]/20">
                      <p className="text-[9px] text-black/40 uppercase tracking-widest mb-2">📚 Fuentes consultadas</p>
                      <div className="flex flex-col gap-2">
                        {msg.citations.map((cite, idx) => (
                          <div key={idx} className="flex items-center gap-2 bg-[#eef5fb] rounded-lg border border-[#a2d6f9]/20 px-3 py-2">
                            <span className="text-[10px] font-bold text-[#1e96fc] bg-[#1e96fc]/10 border border-[#1e96fc]/20 w-6 h-6 shrink-0 rounded flex items-center justify-center">
                              {cite.source_id}
                            </span>
                            <span className="text-xs text-black flex-1 truncate" title={cite.document_name}>
                              {cite.document_name}
                            </span>
                            {/* Open document viewer */}
                            <button
                              onClick={() => openViewer(cite.document_id, cite.document_name, msg.query)}
                              className="shrink-0 px-2 py-1 text-[9px] font-bold bg-[#1e96fc]/15 hover:bg-[#1e96fc]/30 border border-[#1e96fc]/30 hover:border-[#1e96fc]/60 text-[#1e96fc] rounded transition-all"
                              title="Abrir documento"
                            >
                              Ver doc →
                            </button>
                            {/* Jump to graph */}
                            {cite.section_id && (
                              <button
                                onClick={() => onJumpToNode(cite.section_id)}
                                className="shrink-0 px-2 py-1 text-[9px] font-bold bg-[#072ac8]/20 hover:bg-[#072ac8]/40 border border-[#a2d6f9]/30 text-white rounded transition-all"
                                title="Ver en grafo"
                              >
                                🗺️ Grafo
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {searching && (
              <div className="flex justify-start">
                <div className="bg-[#eef5fb] rounded-2xl p-4 flex items-center gap-3">
                  <div className="flex gap-1">
                    <div className="w-2 h-2 bg-[#1e96fc] rounded-full animate-bounce [animation-delay:-0.3s]"></div>
                    <div className="w-2 h-2 bg-[#1e96fc] rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                    <div className="w-2 h-2 bg-[#1e96fc] rounded-full animate-bounce"></div>
                  </div>
                  <span className="text-xs text-black/60">Analizando documentos...</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Input area */}
          <div className="p-6 bg-[#eef5fb] border-t border-[#a2d6f9]/20">
            <form onSubmit={handleSearch} className="relative">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Pregunta sobre tus recursos..."
                className="w-full bg-[#eef5fb] border-2 border-[#a2d6f9]/30 rounded-xl py-4 px-6 pr-16 text-black focus:outline-none focus:border-[#1e96fc] transition-all"
              />
              <button
                type="submit"
                disabled={searching || !query.trim()}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-12 h-10 bg-[#1e96fc] text-[#ffffff] rounded-lg flex items-center justify-center font-bold hover:scale-105 active:scale-95 transition-all disabled:opacity-50"
              >
                ↑
              </button>
            </form>
          </div>
        </main>
      </div>
    </>
  )
}