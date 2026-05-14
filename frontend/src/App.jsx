import { useState, useEffect, useCallback, useRef } from 'react'
import GraphView from './components/GraphView'
import BibliotecaPage from './components/BibliotecaPage'
import BackgroundGraphAnimation from './components/BackgroundGraphAnimation'
import TutorialOverlay from './components/TutorialOverlay'
import './index.css'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000';
console.log('API base URL:', API);

function App() {
  const [documents, setDocuments] = useState([])
  const [currentFile, setCurrentFile] = useState(null)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(null)
  const [fileInputKey, setFileInputKey] = useState(0)
  const [graphRefreshKey, setGraphRefreshKey] = useState(0)
  const [hiddenDocuments, setHiddenDocuments] = useState(new Set())
  const [collapsedDocs, setCollapsedDocs] = useState(false)
  const [editingDocId, setEditingDocId] = useState(null)
  const [editFilename, setEditFilename] = useState('')
  const [editBridgeTitle, setEditBridgeTitle] = useState('')
  const [editBridgeContent, setEditBridgeContent] = useState('')
  const [selectedModel, setSelectedModel] = useState('google/gemini-2.5-flash')
  const [customModel, setCustomModel] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [uploadTab, setUploadTab] = useState('archivos')
  const [imageInstructions, setImageInstructions] = useState('')
  const [activeMode, setActiveMode] = useState('biblioteca')

  // New state for Mis Análisis
  const [savedInsights, setSavedInsights] = useState([])
  const [viewInsight, setViewInsight] = useState(null)

  const fileInputRef = useRef(null)
  const imageInputRef = useRef(null)

  // Fetch documents from backend
  const fetchDocuments = useCallback(async () => {
    try {
      const res = await fetch(`${API}/documents`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const docs = data.documents || []
      // Clean LLM artifacts from document data
      const cleanedDocs = docs.map(doc => {
        // Clean filename
        const cleanFilename = doc.filename ? doc.filename.replace(/\`}[,\s]*/g, '').trim() : doc.filename
        // Clean sections and ideas
        const cleanSections = doc.sections?.map(section => {
          const cleanHeading = section.heading ? section.heading.replace(/\`}[,\s]*/g, '').trim() : section.heading
          const cleanContent = section.content ? section.content.replace(/\`}[,\s]*/g, '').trim() : section.content
          const cleanIdeas = section.ideas?.map(idea => {
            const cleanMainIdea = idea.main_idea ? idea.main_idea.replace(/\`}[,\s]*/g, '').trim() : idea.main_idea
            return { ...idea, main_idea: cleanMainIdea }
          }) || []
          return { ...section, heading: cleanHeading, content: cleanContent, ideas: cleanIdeas }
        }) || []
        // Clean connected_ideas for bridges
        const cleanConnectedIdeas = doc.connected_ideas?.map(ci => ({
          ...ci,
          main_idea: ci.main_idea ? ci.main_idea.replace(/\`}[,\s]*/g, '').trim() : ci.main_idea
        })) || []
        return {
          ...doc,
          filename: cleanFilename,
          sections: cleanSections,
          connected_ideas: cleanConnectedIdeas
        }
      })
      // Build hidden set from metadata
      const hiddenSet = new Set()
      cleanedDocs.forEach(doc => {
        if (doc.doc_metadata?.hidden) {
          hiddenSet.add(doc.id)
        }
      })

      setHiddenDocuments(hiddenSet)
      setDocuments(cleanedDocs)
    } catch (err) {
      console.error('Failed to fetch documents:', err)
    }
  }, [])

  // Load documents on mount
  useEffect(() => {
    fetchDocuments()
    fetchInsights()
  }, [fetchDocuments])

  const fetchInsights = async () => {
    try {
      const res = await fetch(`${API}/api/insights`)
      if (res.ok) {
        const data = await res.json()
        setSavedInsights(data)
      }
    } catch (e) {
      console.error(e)
    }
  }

  const deleteInsight = async (id, e) => {
    e.stopPropagation()
    if (!window.confirm("¿Seguro que deseas borrar este análisis?")) return
    try {
      await fetch(`${API}/api/insights/${id}`, { method: 'DELETE' })
      fetchInsights()
    } catch (e) {
      console.error(e)
    }
  }

  const handleFileSelect = (e) => {
    const input = e.target
    if (!input || !input.files || !input.files[0]) {
      return
    }
    const file = input.files[0]
    setCurrentFile(file)
    setError(null)
    setSuccess(null)
  }

  const handleUpload = async () => {
    if (!currentFile) return

    setProcessing(true)
    setError(null)
    setSuccess(null)

    try {
      const formData = new FormData()
      formData.append('file', currentFile)
      formData.append('llm_model', selectedModel === 'otro' ? customModel : selectedModel)

      const res = await fetch(`${API}/upload`, {
        method: 'POST',
        body: formData,
      })

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        throw new Error(errBody.detail || `Upload failed: ${res.status}`)
      }

      const result = await res.json()
      setSuccess(result.message)
      setGraphRefreshKey(k => k + 1)
      setCurrentFile(null)
      // Reset file input
      setFileInputKey(k => k + 1)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      // Re-fetch the full list from the API
      await fetchDocuments()
    } catch (err) {
      setError(err.message)
    } finally {
      setProcessing(false)
    }
  }

  const handleImageUpload = async () => {
    if (!currentFile) return
    setError(null)
    setSuccess(null)
    setProcessing(true)

    try {
      const formData = new FormData()
      formData.append('file', currentFile)
      formData.append('instructions', imageInstructions)
      formData.append('llm_model', selectedModel === 'otro' ? customModel : selectedModel)

      const res = await fetch(`${API}/analyze_image`, {
        method: 'POST',
        body: formData
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.detail || 'Error en el servidor al analizar imagen')
      }

      setSuccess(data.message || 'Imagen procesada')
      setImageInstructions('')
      setCurrentFile(null)
      if (imageInputRef.current) imageInputRef.current.value = null
      await fetchDocuments()
      setGraphRefreshKey(k => k + 1)
    } catch (err) {
      console.error(err)
      setError(err.message || 'Error al procesar imagen')
    } finally {
      setProcessing(false)
    }
  }

  const handleDeleteDocument = async (docId) => {
    try {
      const res = await fetch(`${API}/documents/${docId}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        throw new Error(errBody.detail || `Delete failed: ${res.status}`)
      }
      const result = await res.json()
      setSuccess(result.message)
      // Remove from hidden set if present
      setHiddenDocuments(prev => {
        const newSet = new Set(prev)
        newSet.delete(docId)
        return newSet
      })
      await fetchDocuments()
      setGraphRefreshKey(k => k + 1)
    } catch (err) {
      setError(`Error eliminando documento: ${err.message}`)
    }
  }

  const handleHideDocument = async (docId, hide) => {
    try {
      const res = await fetch(`${API}/documents/${docId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ hidden: hide }),
      })
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        throw new Error(errBody.detail || `Hide failed: ${res.status}`)
      }
      const result = await res.json()
      if (hide) {
        setSuccess('Documento ocultado')
        setHiddenDocuments(prev => {
          const newSet = new Set(prev)
          newSet.add(docId)
          return newSet
        })
      } else {
        setSuccess('Documento mostrado')
        setHiddenDocuments(prev => {
          const newSet = new Set(prev)
          newSet.delete(docId)
          return newSet
        })
      }
      await fetchDocuments()
      setGraphRefreshKey(k => k + 1)
    } catch (err) {
      setError(`Error ocultando documento: ${err.message}`)
    }
  }

  const handleEditFilename = async (docId, newFilename) => {
    if (!newFilename.trim()) {
      setError('El nombre del documento no puede estar vacío')
      return
    }
    try {
      const res = await fetch(`${API}/documents/${docId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ filename: newFilename.trim() }),
      })
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        throw new Error(errBody.detail || `Edit failed: ${res.status}`)
      }
      const result = await res.json()
      setSuccess('Nombre actualizado')
      setEditingDocId(null)
      setEditFilename('')
      await fetchDocuments()
    } catch (err) {
      setError(`Error editando documento: ${err.message}`)
    }
  }

  const handleSaveBridgeEdit = async (docId) => {
    try {
      const payload = {}
      if (editBridgeTitle.trim()) payload.title = editBridgeTitle.trim()
      if (editBridgeContent.trim()) payload.content = editBridgeContent.trim()
      const res = await fetch(`${API}/documents/${docId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        throw new Error(errBody.detail || `Edit bridge failed: ${res.status}`)
      }
      const result = await res.json()
      setSuccess('Puente actualizado')
      setEditingDocId(null)
      setEditBridgeTitle('')
      setEditBridgeContent('')
      await fetchDocuments()
      setGraphRefreshKey(k => k + 1)
    } catch (err) {
      setError(`Error guardando puente: ${err.message}`)
    }
  }

  const openEditBridge = (doc) => {
    const title = doc.sections?.[0]?.ideas?.[0]?.main_idea || ''
    const content = doc.sections?.[0]?.content || ''
    setEditBridgeTitle(title)
    setEditBridgeContent(content)
    setEditingDocId(doc.id)
  }

  const cancelEditBridge = () => {
    setEditingDocId(null)
    setEditBridgeTitle('')
    setEditBridgeContent('')
  }

  return (
    <div className="min-h-screen bg-[#f8fafd] text-black relative z-0">
      <BackgroundGraphAnimation />
      <div className="max-w-[1400px] mx-auto px-4 py-8 sm:px-6 lg:px-8 relative z-10">
        {/* Global Navigation - Biblioteca / Mi Graffo */}
        <div className="flex justify-center mb-10 pt-4">
          <div data-tutorial="nav" className="bg-[#eef5fb] backdrop-blur-md rounded-2xl p-1.5 border border-[#a2d6f9]/30 flex gap-2 shadow-2xl">
            <button
              onClick={() => setActiveMode('biblioteca')}
              className={`px-8 py-3 rounded-xl font-extrabold text-sm transition-all duration-300 flex items-center gap-2 ${activeMode === 'biblioteca'
                ? 'bg-[#1e96fc] text-[#ffffff] shadow-[0_0_20px_rgba(45,212,191,0.4)] scale-105'
                : 'text-black/60 hover:text-black hover:bg-[#072ac8]/30'
                }`}
            >
              📚 BIBLIOTECA
            </button>
            <button
              onClick={() => setActiveMode('grafo')}
              className={`px-8 py-3 rounded-xl font-extrabold text-sm transition-all duration-300 flex items-center gap-2 ${activeMode === 'grafo'
                ? 'bg-[#072ac8] text-white shadow-[0_0_20px_rgba(69,123,157,0.4)] scale-105'
                : 'text-black/60 hover:text-black hover:bg-[#072ac8]/30'
                }`}
            >
              🗺️ MI GRAFFO
            </button>
          </div>
        </div>

        {activeMode === 'biblioteca' ? (
          <BibliotecaPage
            documents={documents}
            onJumpToNode={(id) => {
              setActiveMode('grafo');
              // GraphView handles initial node click via its own state if we pass something, 
              // but for now the user just wants to go there. 
              // We'll need to pass this ID to GraphView.
              window.targetNodeId = id;
            }}
          />
        ) : (
          <>
            {/* Header */}
            <header className="mb-12 text-center relative animate-in fade-in zoom-in duration-500">
              <button
                data-tutorial="model-selector"
                onClick={() => setShowSettings(!showSettings)}
                className="absolute right-0 top-0 px-3 py-2 bg-[#eef5fb] rounded-lg border border-[#a2d6f9] text-sm font-bold text-white hover:bg-[#072ac8]/30 transition-colors z-20"
              >
                ⚙️ Modelo IA
              </button>

              {showSettings && (
                <div className="absolute right-0 top-12 mt-2 w-64 bg-[#eef5fb] border border-[#a2d6f9] rounded-lg p-4 shadow-2xl z-50 text-left">
                  <label className="block text-sm font-bold text-black mb-2">Motor OpenRouter</label>
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="w-full bg-[#eef5fb] border border-[#a2d6f9] rounded p-2 text-black text-sm focus:outline-none focus:border-[#a2d6f9] mb-2"
                  >
                    <option value="google/gemini-2.5-flash">Gemini 2.5 Flash</option>
                    <option value="google/gemini-2.5-pro">Gemini 2.5 Pro</option>
                    <option value="anthropic/claude-3.5-sonnet">Claude 3.5 Sonnet</option>
                    <option value="anthropic/claude-3-haiku">Claude 3 Haiku</option>
                    <option value="openai/gpt-4o-mini">GPT-4o Mini</option>
                    <option value="meta-llama/llama-3.1-8b-instruct:free">Llama 3.1 8B (Gratis)</option>
                    <option value="otro">Otro (Custom)</option>
                  </select>
                  {selectedModel === 'otro' && (
                    <input
                      type="text"
                      value={customModel}
                      onChange={(e) => setCustomModel(e.target.value)}
                      placeholder="Ej: google/gemma-4-31b-it:free"
                      className="w-full bg-[#eef5fb] border border-[#fcf300] rounded p-2 text-black text-sm focus:outline-none mb-2"
                    />
                  )}
                  <p className="text-[10px] text-black/60 leading-tight">
                    Modelos premium requieren créditos. Usa Gemini Flash o Llama si estás en plan gratuito.
                  </p>
                </div>
              )}

              <h1 className="text-4xl md:text-5xl lg:text-6xl font-extrabold text-black tracking-tight mb-4 pt-6 md:pt-0">
                Populis Graffo
              </h1>
              <p className="text-lg text-black opacity-90">
                Analiza, organiza y visualiza ideas desde documentos
              </p>
            </header>

            <main className="flex flex-col lg:flex-row gap-8 items-start animate-in slide-in-from-left duration-700">

              {/* Left Column: Forms and Lists */}
              <div className="w-full lg:w-[320px] xl:w-[380px] flex flex-col gap-6 shrink-0 lg:sticky lg:top-8 lg:max-h-[calc(100vh-64px)] overflow-y-auto pr-2 custom-scrollbar">
                {/* Upload Section */}
                <section data-tutorial="upload-section" className="bg-[#eef5fb] rounded-xl p-6 sm:p-8 shadow-lg border-b-4 border-[#a2d6f9]">
                  <div className="flex items-center gap-4 mb-6">
                    <h2 className="text-2xl font-bold text-black">
                      Carga de Datos
                    </h2>
                    <div data-tutorial="upload-tabs" className="flex bg-[#eef5fb] rounded-lg p-1 border border-[#a2d6f9]/30">
                      <button
                        onClick={() => { setUploadTab('archivos'); setCurrentFile(null); if (fileInputRef.current) fileInputRef.current.value = null; }}
                        className={`px-3 py-1.5 text-sm font-bold rounded ${uploadTab === 'archivos' ? 'bg-[#072ac8] text-white shadow' : 'text-black/60 hover:text-black'}`}
                      >📄 Documentos</button>
                      <button
                        onClick={() => { setUploadTab('imagenes'); setCurrentFile(null); if (imageInputRef.current) imageInputRef.current.value = null; }}
                        className={`px-3 py-1.5 text-sm font-bold rounded ${uploadTab === 'imagenes' ? 'bg-[#1e96fc] text-[#ffffff] shadow' : 'text-[#1e96fc]/60 hover:text-[#1e96fc]'}`}
                      >🖼️ IA Imagen</button>
                    </div>
                  </div>

                  {uploadTab === 'archivos' ? (
                    <div className="space-y-4 animate-in fade-in">
                      <label htmlFor="file-upload" className="block font-medium text-black">
                        Selecciona un archivo (.txt, .pdf, .xlsx, .xls, .xlsm, .csv)
                      </label>
                      <input
                        data-tutorial="file-input"
                        ref={fileInputRef}
                        key={fileInputKey}
                        id="file-upload"
                        type="file"
                        accept=".txt,.pdf,.xlsx,.xls,.xlsm,.csv"
                        className="block w-full max-w-full text-sm text-slate-800 bg-white border-2 border-[#a2d6f9] rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-[#a2d6f9] disabled:opacity-50 file:mr-3 file:py-2.5 file:px-4 file:rounded-l-sm file:border-0 file:bg-[#072ac8] file:text-white file:font-semibold hover:file:bg-[#a2d6f9] hover:file:text-black file:cursor-pointer cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap"
                        onChange={handleFileSelect}
                        onInput={handleFileSelect}
                        disabled={processing}
                      />

                      {currentFile && (
                        <p className="text-sm text-black">
                          Archivo: <span className="font-bold text-black">{currentFile.name}</span>
                          <span className="ml-2 opacity-60">({Math.round(currentFile.size / 1024)} KB)</span>
                        </p>
                      )}

                      <button
                        onClick={handleUpload}
                        disabled={!currentFile || processing}
                        className="w-full bg-[#072ac8] text-white font-bold py-3 px-8 rounded-lg shadow-lg border-2 border-transparent hover:border-[#a2d6f9] hover:bg-[#a2d6f9] hover:text-[#ffffff] transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-[#a2d6f9] focus:ring-offset-2 focus:ring-offset-[#ffffff] disabled:opacity-50 disabled:cursor-not-allowed uppercase tracking-wide"
                      >
                        {processing ? 'Procesando...' : 'Subir y Analizar'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4 animate-in fade-in">
                      <div className="bg-[#1e96fc]/10 p-3 rounded border border-[#1e96fc]/30 mb-2">
                        <p className="text-xs text-black"><strong>Visión IA:</strong> Sube diagramas, infografías o mapas mentales. La IA de OpenRouter "verá" la imagen, extraerá su estructura lógica y creará un Grafo jugable de ella automáticamente.</p>
                      </div>

                      <input
                        ref={imageInputRef}
                        id="image-upload"
                        type="file"
                        accept="image/png, image/jpeg, image/jpg, image/webp"
                        className="block w-full max-w-full text-sm text-slate-800 bg-white border-2 border-[#1e96fc]/50 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-[#1e96fc] disabled:opacity-50 file:mr-3 file:py-2.5 file:px-4 file:rounded-l-sm file:border-0 file:bg-[#1e96fc] file:text-white file:font-semibold hover:file:bg-[#a2d6f9] hover:file:text-black file:cursor-pointer cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap"
                        onChange={handleFileSelect}
                        disabled={processing}
                      />

                      {currentFile && (
                        <p className="text-sm text-[#1e96fc]">
                          Imagen: <span className="font-bold text-black">{currentFile.name}</span>
                        </p>
                      )}

                      <textarea
                        value={imageInstructions}
                        onChange={(e) => setImageInstructions(e.target.value)}
                        placeholder="Instrucciones para la IA: Ej. Extrae todos los conceptos de este mapa conceptual y descríbelos detalladamente."
                        className="block w-full max-w-full px-3 py-2 bg-white border-2 border-[#1e96fc]/40 rounded-lg shadow-sm text-sm text-black focus:outline-none focus:ring-2 focus:ring-[#1e96fc] resize-y min-h-[80px]"
                      />

                      <button
                        onClick={handleImageUpload}
                        disabled={!currentFile || processing}
                        className="w-full bg-[#1e96fc] text-[#ffffff] font-bold py-3 px-8 rounded-lg shadow-lg border-2 border-transparent hover:border-[#000000] hover:bg-[#000000] transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed uppercase tracking-wide"
                      >
                        {processing ? 'Analizando Visión...' : 'Procesar Imagen con IA'}
                      </button>
                    </div>
                  )}

                  {error && (
                    <div className="mt-4 p-4 bg-[#ffc600]/20 border-2 border-[#ffc600] rounded-lg" role="alert">
                      <p className="text-[#ffc600] font-bold">Error: {error}</p>
                    </div>
                  )}

                  {success && !error && (
                    <div className="mt-4 p-4 bg-[#072ac8]/20 border-2 border-[#a2d6f9] rounded-lg" role="status">
                      <p className="text-black font-bold">{success}</p>
                    </div>
                  )}
                </section>

                {/* Mis Análisis List Section */}
                <section data-tutorial="my-analyses" className="bg-[#eef5fb] rounded-xl p-6 sm:p-8 shadow-lg border-b-4 border-[#1e96fc] mt-6">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-xl font-bold text-[#1e96fc] flex items-center gap-2">
                      <span>📚</span> Mis Análisis
                    </h2>
                    <button onClick={fetchInsights} className="text-black/60 hover:text-black text-sm">
                      ↻
                    </button>
                  </div>

                  {savedInsights.length === 0 ? (
                    <p className="text-sm text-black/40 italic text-center py-4">No tienes análisis guardados.</p>
                  ) : (
                    <div className="space-y-3">
                      {savedInsights.map(insight => (
                        <div
                          key={insight.id}
                          onClick={() => setViewInsight(insight)}
                          className="bg-[#eef5fb] border border-[#a2d6f9]/30 rounded-lg p-3 hover:border-[#1e96fc]/50 cursor-pointer transition-all group"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-sm font-bold text-black line-clamp-2">{insight.title}</h3>
                            <button
                              onClick={(e) => deleteInsight(insight.id, e)}
                              className="opacity-0 group-hover:opacity-100 text-[#ffc600] hover:bg-[#ffc600]/10 w-6 h-6 rounded flex items-center justify-center shrink-0"
                              title="Eliminar"
                            >
                              ×
                            </button>
                          </div>
                          <p className="text-[10px] text-black/50 mt-1 uppercase tracking-wider">{new Date(insight.created_at).toLocaleDateString()}</p>
                          {insight.prompt && (
                            <p className="text-xs text-black/70 mt-2 line-clamp-1 italic">
                              Prompt: {insight.prompt}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-1 mt-2">
                            <span className="text-[9px] bg-[#072ac8]/20 text-white px-1.5 py-0.5 rounded border border-[#a2d6f9]/20">{insight.model_used}</span>
                            <span className="text-[9px] bg-[#1e96fc]/10 text-[#1e96fc] px-1.5 py-0.5 rounded border border-[#1e96fc]/20">{insight.context_nodes?.length || 0} nudos analizados</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

              </div>

              {/* Right Column: Graph Visualization Section */}
              <div className="flex-1 w-full min-w-0 flex flex-col lg:h-[calc(100vh-64px)]">
                <GraphView
                  refreshKey={graphRefreshKey}
                  selectedModel={selectedModel === 'otro' ? customModel : selectedModel}
                  documents={documents}
                  hiddenDocuments={hiddenDocuments}
                  onDeleteDocument={handleDeleteDocument}
                  onHideDocument={handleHideDocument}
                  onEditFilename={handleEditFilename}
                  onSaveBridgeEdit={handleSaveBridgeEdit}
                />
              </div>
            </main>
          </>
        )}


        {/* Footer */}
        {viewInsight && (
          <div className="fixed inset-0 bg-black/60 z-[100] flex justify-end animate-in fade-in" onClick={() => setViewInsight(null)}>
            <div className="w-full max-w-2xl bg-[#eef5fb] h-full shadow-2xl flex flex-col border-l border-[#a2d6f9]/30" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between p-4 border-b border-[#a2d6f9]/20 bg-[#eef5fb]">
                <div>
                  <h2 className="text-lg font-bold text-[#1e96fc]">{viewInsight.title}</h2>
                  <p className="text-xs text-black/60 mt-1">Generado con {viewInsight.model_used} • {new Date(viewInsight.created_at).toLocaleString()}</p>
                </div>
                <button onClick={() => setViewInsight(null)} className="w-8 h-8 rounded-lg bg-[#ffc600]/10 text-[#ffc600] flex items-center justify-center font-bold hover:bg-[#ffc600]/20">
                  ✕
                </button>
              </div>
              <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
                {viewInsight.prompt && (
                  <div className="mb-6 p-4 bg-[#fcf300]/10 border border-[#fcf300]/20 rounded-xl">
                    <span className="text-[10px] uppercase font-bold text-[#fcf300] tracking-widest">Instrucción original</span>
                    <p className="text-sm text-black mt-1">{viewInsight.prompt}</p>
                  </div>
                )}
                <div
                  className="prose prose-invert prose-p:leading-relaxed prose-pre:bg-[#eef5fb] prose-pre:border prose-pre:border-[#a2d6f9]/30 max-w-none text-black/90"
                  dangerouslySetInnerHTML={{
                    __html: viewInsight.content
                      // simple markdown to html for preview
                      .replace(/^# (.*$)/gim, '<h1 class="text-2xl font-bold text-black mt-6 mb-4 pb-2 border-b border-[#a2d6f9]/20">$1</h1>')
                      .replace(/^## (.*$)/gim, '<h2 class="text-xl font-bold text-[#fcf300] mt-6 mb-3">$1</h2>')
                      .replace(/^### (.*$)/gim, '<h3 class="text-lg font-bold text-[#1e96fc] mt-4 mb-2">$1</h3>')
                      .replace(/\*\*(.*)\*\*/gim, '<strong class="text-black">$1</strong>')
                      .replace(/```([\s\S]*?)```/gim, '<pre class="p-4 rounded-lg my-4 text-xs overflow-x-auto"><code>$1</code></pre>')
                      .replace(/^\* (.*$)/gim, '<li class="ml-4 list-disc marker:text-[#1e96fc] text-sm my-1">$1</li>')
                      .replace(/^- (.*$)/gim, '<li class="ml-4 list-disc marker:text-[#fcf300] text-sm my-1">$1</li>')
                  }}
                />
              </div>
            </div>
          </div>
        )}
        <footer className="mt-12 text-center text-black/50 border-t-2 border-[#a2d6f9]/30 pt-8">
          <p className="text-sm">
            Session YY &bull;  {new Date().getFullYear()}
          </p>
        </footer>
      </div>

      {/* Tutorial Overlay — discrete trigger button + step-by-step spotlight */}
      <TutorialOverlay onModeChange={setActiveMode} />
    </div>
  )
}

export default App
