import { useState, useEffect, useRef, useCallback, useMemo, forwardRef, useImperativeHandle } from 'react'
import ForceGraph2D from 'react-force-graph-2d'
import { BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, Legend, ResponsiveContainer } from 'recharts'
import html2pdf from 'html2pdf.js'
import pptxgen from 'pptxgenjs'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

const DOC_COLORS = [
  '#ffc600', '#2a9d8f', '#072ac8', '#e9c46a', '#fcf300',
  '#ffffff', '#a2d6f9', '#b5838d', '#1e96fc', '#ffb4a2',
]

const NODE_COLORS = {
  document: '#ffc600',
  section: '#072ac8',
  intermedio: '#1e96fc',
  idea: '#fcf300'
}

const LEVEL_VAL = { document: 12, section: 8, intermedio: 8, idea: 4 }

function GraphView({
  refreshKey = 0,
  selectedModel = 'google/gemini-2.5-flash',
  documents = [],
  hiddenDocuments = new Set(),
  onDeleteDocument,
  onHideDocument,
  onEditFilename,
  onSaveBridgeEdit
}) {
  const [loading, setLoading] = useState(true)
  const [graphKey, setGraphKey] = useState(0)
  const [activeTab, setActiveTab] = useState('documentos')
  const [panelUpdateFlag, setPanelUpdateFlag] = useState(0)
  const [showBridges, setShowBridges] = useState(false)
  const [showBridgeModal, setShowBridgeModal] = useState(false)
  // Edit modal state
  const [editingNode, setEditingNode] = useState(null)
  const [editMode, setEditMode] = useState(null)
  const [editValues, setEditValues] = useState({ name: '', content: '' })
  const [saving, setSaving] = useState(false)
  const [hoverNodeId, setHoverNodeId] = useState(null)
  const fgRef = useRef(null)
  const canvasContainerRef = useRef(null)

  // ALL refs — no camera-moving renders
  const graphDataRef = useRef(null)
  const hoverNodeRef = useRef(null)
  const selectedNodeIdsRef = useRef([])
  const tooltipEl = useRef(null)

  // Zoom controls
  const handleZoomIn = useCallback(() => {
    if (fgRef.current) {
      const currentZoom = fgRef.current.zoom()
      fgRef.current.zoom(currentZoom * 1.3, 400)
    }
  }, [])

  const handleZoomOut = useCallback(() => {
    if (fgRef.current) {
      const currentZoom = fgRef.current.zoom()
      fgRef.current.zoom(currentZoom / 1.3, 400)
    }
  }, [])

  const handleResetZoom = useCallback(() => {
    if (fgRef.current) {
      fgRef.current.centerAt(0, 0, 400)
      fgRef.current.zoom(1, 400)
    }
  }, [])

  const fetchGraph = useCallback(async () => {
    try {
      setLoading(true)
      const res = await fetch(`${API}/graph`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()

      const nodes = data.nodes.map(n => ({
        ...n,
        id: String(n.id),
        name: ((n.label || n.name || '') + '').replace(/\`}[,\s]*/g, '').trim(),
        val: LEVEL_VAL[n.level] || 2,
      }))

      const edges = data.edges.map(e => {
        const srcNode = nodes.find(n => n.id === String(e.source))
        const tgtNode = nodes.find(n => n.id === String(e.target))
        const crossDoc = srcNode && tgtNode && srcNode.document !== tgtNode.document
        return {
          source: String(e.source),
          target: String(e.target),
          type: (e.type === 'similar' && crossDoc) ? 'suggested' : (e.type || 'similar'),
          confidence: e.confidence || 0,
        }
      })

      graphDataRef.current = { nodes, edges }
      selectedNodeIdsRef.current = []
      hoverNodeRef.current = null
      setPanelUpdateFlag(f => f + 1)
    } catch (err) {
      console.error('Failed to fetch graph:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchGraph()
  }, [refreshKey, fetchGraph])

  useEffect(() => {
    if (fgRef.current && graphDataRef.current) {
      const linkForce = fgRef.current.d3Force('link')
      if (linkForce) {
        linkForce.distance(link => {
          if (link.type === 'suggested') return 200
          return 30
        }).strength(link => {
          if (link.type === 'suggested') return 0
          if (link.type === 'bridge') return 0.5
          return 1
        })

        const chargeForce = fgRef.current.d3Force('charge')
        if (chargeForce) {
          chargeForce.strength(-150)
        }
        fgRef.current.d3ReheatSimulation()
      }
    }
  }, [panelUpdateFlag])

  const docColorMap = useMemo(() => {
    if (!graphDataRef.current) return {}
    const map = {}
    graphDataRef.current.nodes.forEach(n => {
      if (n.level === 'document' && n.db_id) {
        map[n.document] = DOC_COLORS[n.db_id % DOC_COLORS.length]
      }
    })
    return map
  }, [panelUpdateFlag])

  // Compute filtered graph data based on hiddenDocuments
  const filteredGd = useMemo(() => {
    const gd = graphDataRef.current || { nodes: [], edges: [] }
    const nodes = gd.nodes.filter(n => {
      // Filter 1: Check if the document still exists in our main documents list
      // (This prevents "ghost" nodes after deletion)
      const activeDocNames = new Set(documents.map(d => d.filename))
      if (!activeDocNames.has(n.document)) return false

      // Filter 2: Check for hidden documents
      const docNode = gd.nodes.find(dn => dn.level === 'document' && dn.document === n.document)
      if (docNode && docNode.db_id && hiddenDocuments.has(docNode.db_id)) return false
      return true
    })
    const nodeIds = new Set(nodes.map(n => n.id))
    const edges = (gd.edges || []).filter(e => nodeIds.has(e.source) && nodeIds.has(e.target))
    return { nodes, edges }
  }, [panelUpdateFlag, documents, hiddenDocuments])

  const selectedNodesList = useMemo(() => {
    const sel = selectedNodeIdsRef.current
    if (!graphDataRef.current || sel.length === 0) return []
    const selSet = new Set(sel)
    return graphDataRef.current.nodes.filter(n => selSet.has(n.id))
  }, [panelUpdateFlag])

  const edgeData = useMemo(() => {
    const sel = selectedNodeIdsRef.current
    if (!graphDataRef.current || !graphDataRef.current.edges || sel.length < 2) return { existing: [], virtual: [] }
    const gd = graphDataRef.current
    const selSet = new Set(sel)
    const existingPairs = new Set()

    const existing = []
    gd.edges.forEach(e => {
      if (selSet.has(e.source) && selSet.has(e.target)) {
        existingPairs.add([e.source, e.target].sort().join('--'))
        existing.push(e)
      }
    })

    const virtual = []
    for (let i = 0; i < sel.length; i++) {
      for (let j = i + 1; j < sel.length; j++) {
        const pair = [sel[i], sel[j]].sort().join('--')
        if (!existingPairs.has(pair)) {
          virtual.push({ source: sel[i], target: sel[j] })
        }
      }
    }
    return { existing, virtual }
  }, [panelUpdateFlag])

  const virtualLinks = useMemo(() => {
    const sel = selectedNodeIdsRef.current
    if (!graphDataRef.current || !graphDataRef.current.edges || sel.length < 2) return []
    const gd = graphDataRef.current
    const selSet = new Set(sel)
    const existingPairs = new Set()
    gd.edges.forEach(e => {
      if (selSet.has(e.source) && selSet.has(e.target)) {
        existingPairs.add([e.source, e.target].sort().join('--'))
      }
    })
    const virtual = []
    for (let i = 0; i < sel.length; i++) {
      for (let j = i + 1; j < sel.length; j++) {
        const pair = [sel[i], sel[j]].sort().join('--')
        if (!existingPairs.has(pair)) {
          virtual.push({ source: sel[i], target: sel[j], type: 'virtual', confidence: 0 })
        }
      }
    }
    return virtual
  }, [panelUpdateFlag])

  const setSelection = useCallback((sel) => {
    selectedNodeIdsRef.current = sel
    setPanelUpdateFlag(f => f + 1)
    if (fgRef.current) fgRef.current.d3ReheatSimulation()
  }, [])

  const onNodeClick = useCallback((clickedNode, event) => {
    if (!graphDataRef.current) return
    const sel = selectedNodeIdsRef.current
    const nodeId = clickedNode.id
    const isMultiSelect = event?.ctrlKey || event?.metaKey // Ctrl (Windows/Linux) or Cmd (Mac)
    if (isMultiSelect) {
      // Toggle without clearing others
      setSelection(sel.includes(nodeId) ? sel.filter(id => id !== nodeId) : [...sel, nodeId])
    } else {
      // Single selection (replace)
      setSelection([nodeId])
    }
  }, [setSelection])

  const clearSelection = useCallback(() => setSelection([]), [setSelection])
  const removeNodeSelection = useCallback((nodeId) => {
    setSelection(selectedNodeIdsRef.current.filter(id => id !== nodeId))
  }, [setSelection])

  // Edit node handlers
  const cancelEdit = useCallback(() => {
    setEditingNode(null)
    setEditMode(null)
    setEditValues({ name: '', content: '' })
  }, [])

  const startEditNode = useCallback((node) => {
    if (node.level === 'document' || node.level === 'intermedio') {
      const docId = node.db_id
      if (!docId) {
        console.warn('Node missing db_id', node)
        alert('No se puede editar este nodo: falta identificador')
        return
      }
      if (node.level === 'document') {
        setEditMode('document')
        setEditValues({ name: node.name || '' })
      } else {
        setEditMode('bridge')
        setEditValues({
          name: node.name || '',
          content: node.content || ''
        })
      }
      setEditingNode(node)
    } else {
      alert('Este tipo de nodo no se puede editar directamente.')
    }
  }, [])

  const saveEdit = useCallback(async () => {
    if (!editingNode) return
    setSaving(true)
    try {
      const docId = editingNode.db_id
      if (editMode === 'document') {
        const res = await fetch(`${API}/documents/${docId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: editValues.name.trim() })
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.detail || 'Error actualizando documento')
        }
      } else if (editMode === 'bridge') {
        const res = await fetch(`${API}/documents/${docId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: editValues.name.trim(),
            content: editValues.content.trim()
          })
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.detail || 'Error actualizando puente')
        }
      }
      await fetchGraph()
      cancelEdit()
    } catch (err) {
      alert(err.message)
    } finally {
      setSaving(false)
    }
  }, [editingNode, editMode, editValues, fetchGraph, cancelEdit])

  const onNodeHover = useCallback((node) => {
    hoverNodeRef.current = node
    setHoverNodeId(node ? node.id : null)
    const tt = tooltipEl.current
    if (tt) {
      if (!node) { tt.style.display = 'none'; return }
      tt.style.display = 'block'

      // Icon based on level
      const levelIcon = node.level === 'document' ? '📄' : node.level === 'section' ? '📑' : node.level === 'intermedio' ? '🔗' : '💡'
      const levelLabel = node.level === 'intermedio' ? 'Nodo Intermedio' : node.level === 'document' ? 'Documento' : node.level === 'section' ? 'Sección' : 'Idea'

      let html = `<div class="space-y-2">`
      html += `<p class="font-bold text-black text-sm mb-1">${levelIcon} ${node.name}</p>`
      html += `<p class="text-black/60 text-xs">Tipo: ${levelLabel}</p>`

      if (node.document && node.document !== 'Intermedio') {
        html += `<p class="text-black/50 text-xs">📁 ${node.document}</p>`
      }
      if (node.section) {
        html += `<p class="text-black/40 text-xs">📑 ${node.section}</p>`
      }

      // Show connected edges count
      if (graphDataRef.current) {
        const edges = graphDataRef.current.edges
        const incoming = edges.filter(e => e.target === node.id).length
        const outgoing = edges.filter(e => e.source === node.id).length
        if (incoming > 0 || outgoing > 0) {
          html += `<div class="text-black/30 text-xs mt-1">`
          if (outgoing > 0) html += `🔜 ${outgoing} salida${outgoing > 1 ? 's' : ''} `
          if (incoming > 0) html += `🔙 ${incoming} entrada${incoming > 1 ? 's' : ''}`
          html += `</div>`
        }
      }

      if (node.tags?.length > 0) {
        html += `<div class="flex flex-wrap gap-1 mt-2">${node.tags.map(tag =>
          `<span class="px-2 py-0.5 bg-[#072ac8]/30 text-black text-[10px] rounded-full border border-[#a2d6f9]/20">${tag}</span>`
        ).join('')}</div>`
      }

      html += `</div>`
      tt.innerHTML = html
    }
  }, [])

  const bridgeNodes = useMemo(() => {
    if (!graphDataRef.current) return new Set()
    return new Set(
      graphDataRef.current.nodes.filter(n => n.level === 'intermedio').map(n => n.id)
    )
  }, [panelUpdateFlag])

  const bridgeCount = bridgeNodes.size

  const bridgeViewNodes = useMemo(() => {
    if (!showBridges) return []
    const bridgeIds = bridgeNodes
    const connected = new Set(bridgeIds)
    filteredGd.edges.forEach(e => {
      if (e.type === 'bridge') {
        connected.add(e.source)
        connected.add(e.target)
      }
    })
    return filteredGd.nodes.filter(n => connected.has(n.id))
  }, [showBridges, bridgeNodes, filteredGd])

  const bridgeViewLinks = useMemo(() => {
    if (!showBridges) return []
    return filteredGd.edges.filter(e => e.type === 'bridge')
  }, [showBridges, filteredGd])

  const allLinks = useMemo(() => {
    if (showBridges && bridgeViewLinks.length > 0) return bridgeViewLinks
    const base = (filteredGd.edges || []).filter(e => e.type !== 'hierarchy')
    return base.concat(virtualLinks)
  }, [virtualLinks, showBridges, bridgeViewLinks, filteredGd])

  const displayNodes = useMemo(() => {
    if (showBridges && bridgeViewNodes.length > 0) return bridgeViewNodes
    return filteredGd.nodes
  }, [showBridges, bridgeViewNodes, filteredGd])

  const forceGraphData = useMemo(() => ({
    nodes: displayNodes,
    links: allLinks.map(l => ({ ...l }))
  }), [displayNodes, allLinks])

  const getNodeColor = useCallback((node) => {
    const baseColor = docColorMap[node.document] || '#072ac8'
    // Bridge view mode: clean colors, no dimming
    if (showBridges) {
      if (node.level === 'intermedio') return '#1e96fc'
      return baseColor
    }
    const sel = selectedNodeIdsRef.current

    let activeIds = new Set(sel)
    if (hoverNodeId) activeIds.add(hoverNodeId)

    if (activeIds.size > 0) {
      const connectedIds = new Set(activeIds)
      graphDataRef.current?.edges.forEach(e => {
        const sId = String(e.source.id || e.source)
        const tId = String(e.target.id || e.target)
        if (activeIds.has(sId)) connectedIds.add(tId)
        if (activeIds.has(tId)) connectedIds.add(sId)
      })
      if (!connectedIds.has(String(node.id))) return '#e5e7eb'
      if (hoverNodeId && String(node.id) === String(hoverNodeId)) return '#fcf300'
      if (sel.includes(node.id)) return baseColor
    }

    if (node.level === 'intermedio') return '#1e96fc'

    return baseColor
  }, [showBridges, docColorMap, hoverNodeId])

  const getLinkColor = useCallback((link) => {
    const sel = selectedNodeIdsRef.current
    const hovId = hoverNodeId
    const sId = String(link.source.id || link.source)
    const tId = String(link.target.id || link.target)

    const isHovered = hovId && (sId === String(hovId) || tId === String(hovId))
    const isSelected = sel.includes(sId) || sel.includes(tId)

    if (isHovered) {
      return 'rgba(252, 243, 0, 0.9)'
    }

    if (link.type === 'virtual') return 'rgba(255, 107, 107, 0.4)'
    if (link.type === 'suggested') return 'rgba(255, 204, 0, 0.5)'
    if (link.type === 'bridge') return 'rgba(30, 150, 252, 0.8)'

    if (isSelected) {
      if (sel.includes(sId) && sel.includes(tId)) return 'rgba(255, 198, 0, 0.9)'
      return link.type === 'hierarchy' ? 'rgba(7, 42, 200, 0.8)' : 'rgba(162, 214, 249, 0.7)'
    }

    const baseColor = link.type === 'hierarchy' ? 'rgba(7, 42, 200, 0.5)' : 'rgba(162, 214, 249, 0.35)'
    if (hovId || sel.length > 0) return baseColor.replace(/[\d.]+\)$/g, '0.1)')
    return baseColor
  }, [hoverNodeId])

  const getLinkWidth = useCallback((link) => {
    const sel = selectedNodeIdsRef.current
    const hovId = hoverNodeId
    const sId = String(link.source.id || link.source)
    const tId = String(link.target.id || link.target)

    const isHovered = hovId && (sId === String(hovId) || tId === String(hovId))
    const isSelected = sel.includes(sId) || sel.includes(tId)

    if (isHovered) return 3
    if (isSelected) {
      if (sel.includes(sId) && sel.includes(tId)) return 3
      return 2
    }

    if (link.type === 'virtual') return 1.5
    if (link.type === 'suggested') return 1
    if (link.type === 'bridge') return 2.5
    if (link.type === 'hierarchy') return 1.5

    return Math.max(0.5, (link.confidence || 50) / 25)
  }, [hoverNodeId])

  const getLinkLineDash = useCallback((link) => {
    if (link.type === 'virtual') return [4, 4]
    if (link.type === 'suggested') return [4, 6]
    if (link.type === 'bridge') return [6, 3]
    return []
  }, [])

  if (loading) {
    return (
      <div className="bg-[#eef5fb] rounded-xl p-8 shadow-lg border-b-4 border-[#a2d6f9]">
        <h2 className="text-2xl font-bold text-black mb-6">
          Visualizaci&#243;n de Relaciones
        </h2>
        <div className="h-64 sm:h-96 flex items-center justify-center">
          <div className="text-black/70 text-lg font-bold animate-pulse">
            Cargando grafo...
          </div>
        </div>
      </div>
    )
  }

  if (!graphDataRef.current || graphDataRef.current.nodes.length === 0) {
    return (
      <div className="bg-[#eef5fb] rounded-xl p-8 shadow-lg border-b-4 border-[#a2d6f9]">
        <h2 className="text-2xl font-bold text-black mb-6">
          Visualizaci&#243;n de Relaciones
        </h2>
        <div className="h-64 sm:h-96 bg-[#eef5fb] flex items-center justify-center text-black/50 rounded-lg border-2 border-dashed border-[#a2d6f9]/50">
          <p className="text-lg font-bold text-center px-4">
            A&#250;n no hay ideas analizadas.<br />
            <span className="text-sm opacity-70">Sube un documento para comenzar.</span>
          </p>
        </div>
      </div>
    )
  }

  const gd = graphDataRef.current || { nodes: [], edges: [] }
  const docCount = filteredGd.nodes.filter(n => n.level === 'document').length
  const ideaCount = filteredGd.nodes.filter(n => n.level === 'idea').length
  const intermedioCount = filteredGd.nodes.filter(n => n.level === 'intermedio').length
  const crossDocSims = filteredGd.edges.filter(e => {
    if (e.type !== 'similar') return false
    const src = filteredGd.nodes.find(n => n.id === e.source)
    const tgt = filteredGd.nodes.find(n => n.id === e.target)
    return src && tgt && src.document !== tgt.document
  }).length

  // Calculate stats for current selection
  const selCount = selectedNodeIdsRef.current.length
  const selectedEdges = edgeData.existing.length
  const missingEdges = edgeData.virtual.length

  return (
    <div className="bg-[#eef5fb] rounded-xl p-6 sm:p-8 shadow-lg border-b-4 border-[#a2d6f9] flex flex-col h-full overflow-hidden">
      {/* Header with title and controls */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between mb-6 gap-4">
        <div>
          <h2 className="text-2xl font-bold text-black mb-3">
            Análisis de Resultados
          </h2>
          <div className="flex bg-[#eef5fb] rounded-lg p-1 border border-[#a2d6f9]/30 self-start w-fit flex-wrap gap-1">
            <button onClick={() => setActiveTab('documentos')} className={`px-4 py-2 rounded text-sm font-bold transition-all ${activeTab === 'documentos' ? 'bg-[#072ac8] text-white shadow' : 'text-black/60 hover:text-black hover:bg-[#072ac8]/30'}`}>📁 Documentos</button>
            <button data-tutorial="grafo-tab" onClick={() => setActiveTab('grafo')} className={`px-4 py-2 rounded text-sm font-bold transition-all ${activeTab === 'grafo' ? 'bg-[#072ac8] text-white shadow' : 'text-black/60 hover:text-black hover:bg-[#072ac8]/30'}`}>🗺️ Grafo</button>
            <button onClick={() => setActiveTab('bloques')} className={`px-4 py-2 rounded text-sm font-bold transition-all ${activeTab === 'bloques' ? 'bg-[#072ac8] text-white shadow' : 'text-black/60 hover:text-black hover:bg-[#072ac8]/30'}`}>🧱 Bloques</button>
            <button onClick={() => setActiveTab('texto')} className={`px-4 py-2 rounded text-sm font-bold transition-all ${activeTab === 'texto' ? 'bg-[#072ac8] text-white shadow' : 'text-black/60 hover:text-black hover:bg-[#072ac8]/30'}`}>📝 Texto con Ideas</button>
            <button data-tutorial="ia-insight-tab" onClick={() => setActiveTab('generacion')} className={`px-4 py-2 rounded text-sm font-bold transition-all ml-1 ${activeTab === 'generacion' ? 'bg-[#fcf300] text-black shadow' : 'text-[#fcf300]/80 hover:text-[#fcf300] hover:bg-[#fcf300]/20'}`}>🤖 IA Insight</button>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap mb-1">
          {/* Zoom controls */}
          <div className="flex items-center gap-1 bg-[#eef5fb] rounded-lg border border-[#a2d6f9]/30 p-1">
            <button
              onClick={handleZoomOut}
              className="w-8 h-8 flex items-center justify-center text-white hover:bg-[#072ac8]/30 rounded transition-colors"
              title="Alejar"
            >
              −
            </button>
            <span className="text-xs text-black/60 px-2 min-w-[3rem] text-center">
              Zoom
            </span>
            <button
              onClick={handleZoomIn}
              className="w-8 h-8 flex items-center justify-center text-white hover:bg-[#072ac8]/30 rounded transition-colors"
              title="Acercar"
            >
              +
            </button>
            <button
              onClick={handleResetZoom}
              className="ml-1 px-2 py-1 text-[10px] font-bold text-white hover:bg-[#072ac8]/30 rounded transition-colors border border-[#a2d6f9]/30"
              title="Restablecer vista"
            >
              ⟲
            </button>
          </div>

          {/* Bridge toggle */}
          <button
            data-tutorial="bridge-btn"
            onClick={() => { setShowBridges(v => !v); setGraphKey(k => k + 1) }}
            className={`px-4 py-2 text-xs font-bold rounded-lg border-2 transition-all ${showBridges
              ? 'bg-[#1e96fc]/20 border-[#1e96fc] text-[#1e96fc] shadow-[0_0_10px_rgba(45,212,191,0.3)]'
              : 'bg-white border-[#a2d6f9]/40 text-black/40 hover:border-[#a2d6f9]/60'
              }`}
          >
            {showBridges ? '✓ Puentes ON' : '○ Puentes OFF'}
          </button>
        </div>
      </div>


      {/* ── Scrollable tab content ── */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">

      {activeTab === 'documentos' && (
        <TabDocumentos
          documents={documents}
          hiddenDocuments={hiddenDocuments}
          onDelete={onDeleteDocument}
          onHide={onHideDocument}
          onEditFilename={onEditFilename}
          onSaveBridge={onSaveBridgeEdit}
        />
      )}

      {activeTab === 'grafo' && (
        <div className="flex-1 flex flex-col min-h-0 animate-in fade-in duration-300">
          {/* Instructions */}
          {/* Instructions & Legend */}
          <div className="mb-4 p-4 bg-[#eef5fb] rounded-lg border border-[#a2d6f9]/20 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* How to use */}
              <div>
                <p className="text-black/80 mb-2">
                  <strong className="text-[#fcf300]">💡 Cómo usar:</strong>
                </p>
                <ul className="space-y-1 text-black/60">
                  <li>• <span className="text-black">Click</span> en un nodo para seleccionarlo</li>
                  <li>• <span className="text-black">Scroll</span> para acercar/alejar</li>
                  <li>• <span className="text-black">Arrastrar</span> para mover el grafo</li>
                  <li>• <span className="text-black">Shift+Click</span> para seleccionar múltiples</li>
                </ul>
              </div>

              {/* Node types legend */}
              <div>
                <p className="text-black/80 mb-2">
                  <strong className="text-[#fcf300]">🎨 Tipos de nodos:</strong>
                </p>
                <div className="flex flex-wrap gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-[#ffc600] shadow-[0_0_4px_rgba(230,57,70,0.5)]"></span>
                    <span className="text-black/70">Documento</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#072ac8]"></span>
                    <span className="text-black/70">Sección</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#fcf300]"></span>
                    <span className="text-black/70">Idea</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-[#1e96fc] shadow-[0_0_4px_rgba(45,212,191,0.5)]"></span>
                    <span className="text-black/70">Puente</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Edge types */}
            <div className="mt-3 pt-3 border-t border-[#a2d6f9]/20">
              <p className="text-black/80 mb-2">
                <strong className="text-[#fcf300]">🔗 Conexiones:</strong>
              </p>
              <div className="flex flex-wrap gap-4">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-0.5 bg-[rgba(69,123,157,0.6)]"></div>
                  <span className="text-black/60 text-[10px]">Jerarquía</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-6 h-0.5 border-b border-dashed border-[rgba(255,107,107,0.5)]"></div>
                  <span className="text-black/60 text-[10px]">Sin conexión (manual)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-6 h-0.5 border-b border-dashed border-[rgba(255,204,0,0.5)]"></div>
                  <span className="text-black/60 text-[10px]">Similitud entre docs (Sugerida)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-6 h-0.5 border-b border-dotted border-[rgba(45,212,191,0.7)]"></div>
                  <span className="text-black/60 text-[10px]">Puente</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-6 h-0.5 bg-[rgba(230,57,70,0.8)] shadow-[0_0_3px_rgba(230,57,70,0.5)]"></div>
                  <span className="text-black/60 text-[10px]">Seleccionados</span>
                </div>
              </div>
            </div>
          </div>


          <div className="w-full h-[500px] lg:h-[calc(100vh-250px)] lg:min-h-[600px] rounded-lg overflow-hidden border border-[#a2d6f9]/30 shadow-inner bg-[#eef5fb]">
            <ForceGraph2D
              key={graphKey}
              graphData={forceGraphData}
              nodeLabel="name"
              nodeRelSize={1}
              nodeColor={getNodeColor}
              nodeCanvasObjectMode={() => 'after'}
              nodeCanvasObject={(node, ctx, globalScale) => {
                const sel = selectedNodeIdsRef.current
                if (!sel.includes(node.id)) return

                const size = node.val || 4
                const label = node.name || ''
                const fontSize = node.level === 'document' ? 13 : node.level === 'section' ? 10 : 8
                const nc = docColorMap[node.document] || (node.level === 'intermedio' ? '#1e96fc' : '#ffc600')

                // Glow ring
                ctx.beginPath()
                ctx.arc(node.x, node.y, size + 5, 0, 2 * Math.PI)
                ctx.strokeStyle = nc
                ctx.lineWidth = 3 / globalScale
                ctx.globalAlpha = 0.5
                ctx.stroke()

                // Solid ring
                ctx.beginPath()
                ctx.arc(node.x, node.y, size + 2, 0, 2 * Math.PI)
                ctx.strokeStyle = nc
                ctx.lineWidth = 1.5 / globalScale
                ctx.globalAlpha = 1
                ctx.stroke()

                // Label
                ctx.font = `${node.level === 'document' ? 'bold ' : ''}${node.level === 'intermedio' ? 'bold ' : ''}${fontSize}px Arial`
                ctx.fillStyle = '#000000'
                ctx.globalAlpha = 1
                const textWidth = ctx.measureText(label).width
                const displayLabel = textWidth > 160 ? label.slice(0, 30) + '...' : label
                ctx.fillText(displayLabel, node.x + size + 5, node.y + 4)
                ctx.globalAlpha = 1
              }}
              linkCanvasObjectMode={() => 'after'}
              linkCanvasObject={(link, ctx, globalScale) => {
                // Draw + circle on virtual edges
                if (link.type === 'virtual') {
                  const sx = link.source.x || link.source.__x
                  const sy = link.source.y || link.source.__y
                  const tx = link.target.x || link.target.__x
                  const ty = link.target.y || link.target.__y
                  if (sx != null && sy != null && tx != null && ty != null) {
                    const mx = (sx + tx) / 2
                    const my = (sy + ty) / 2
                    const r = Math.max(8, 14 / globalScale)

                    // Glow
                    ctx.beginPath()
                    ctx.arc(mx, my, r + 2, 0, 2 * Math.PI)
                    ctx.fillStyle = 'rgba(16, 185, 129, 0.25)'
                    ctx.globalAlpha = 1
                    ctx.fill()

                    // Circle
                    ctx.beginPath()
                    ctx.arc(mx, my, r, 0, 2 * Math.PI)
                    ctx.fillStyle = 'rgba(16, 185, 129, 0.9)'
                    ctx.fill()
                    ctx.strokeStyle = '#6ee7b7'
                    ctx.lineWidth = 2 / globalScale
                    ctx.stroke()

                    // Plus
                    ctx.font = `bold ${Math.max(8, 15 / globalScale)}px Arial`
                    ctx.fillStyle = '#ffffff'
                    ctx.textAlign = 'center'
                    ctx.textBaseline = 'middle'
                    ctx.fillText('+', mx, my)
                    ctx.textAlign = 'start'
                    ctx.textBaseline = 'alphabetic'
                    ctx.globalAlpha = 1
                  }
                }
              }}
              linkColor={getLinkColor}
              linkLineDash={getLinkLineDash}
              linkWidth={getLinkWidth}
              nodeLabelFontSize={10}
              onNodeClick={onNodeClick}
              onLinkClick={(link) => {
                if (link.type === 'virtual') {
                  setShowBridgeModal(true)
                }
              }}
              onNodeHover={onNodeHover}
              onBackgroundClick={clearSelection}
              backgroundColor="transparent"
              d3AlphaDecay={0.03}
              d3VelocityDecay={0.3}
              ref={fgRef}
              // Enable zoom with mouse wheel
              enableZoomPanInteraction={true}
              // Zoom control with Ctrl+wheel
              onWheel={(evt, prevZoom, setZoom) => {
                if (evt.ctrlKey) {
                  const delta = evt.deltaY > 0 ? 0.9 : 1.1
                  const newZoom = prevZoom * delta
                  if (newZoom >= 0.1 && newZoom <= 10) {
                    fgRef.current?.zoom(newZoom, 150)
                  }
                  evt.preventDefault()
                }
              }}
            />
          </div>

          {showBridgeModal && (
            <BridgeModal
              selectedIds={[...selectedNodeIdsRef.current]}
              onClose={() => { setShowBridgeModal(false) }}
              onSuccess={() => {
                setShowBridgeModal(false)
                clearSelection()
                fetchGraph()
                setGraphKey(k => k + 1)
              }}
            />
          )}

          {/* Hover tooltip */}
          <div
            className="mt-4 p-4 bg-[#eef5fb] border border-[#a2d6f9]/40 rounded-lg text-sm"
            ref={tooltipEl}
            style={{ display: 'none' }}
          />

          {/* Edit Node Modal */}
          {editingNode && (
            <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={cancelEdit}>
              <div className="bg-[#eef5fb] rounded-xl p-6 sm:p-8 max-w-lg w-full mx-4 shadow-2xl border-2 border-[#fcf300]/30" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-xl font-bold text-[#fcf300]">
                    {editMode === 'document' ? '✏️ Editar Documento' : '✏️ Editar Nodo Puente'}
                  </h3>
                  <button onClick={cancelEdit} className="text-black/60 hover:text-black text-2xl leading-none">
                    ×
                  </button>
                </div>
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-black mb-1">
                      {editMode === 'document' ? 'Nombre del archivo:' : 'Título:'}
                    </label>
                    <input
                      type="text"
                      value={editValues.name}
                      onChange={(e) => setEditValues(v => ({ ...v, name: e.target.value }))}
                      className="w-full px-4 py-2 bg-[#eef5fb] border-2 border-[#a2d6f9] rounded-lg text-black placeholder-[#a2d6f9]/30 focus:outline-none focus:ring-2 focus:ring-[#fcf300] focus:border-[#fcf300]"
                      placeholder={editMode === 'document' ? 'Nombre del documento' : 'Título del puente'}
                      autoFocus
                    />
                  </div>
                  {editMode === 'bridge' && (
                    <div>
                      <label className="block text-sm font-medium text-black mb-1">
                        Contenido:
                      </label>
                      <textarea
                        value={editValues.content}
                        onChange={(e) => setEditValues(v => ({ ...v, content: e.target.value }))}
                        rows={4}
                        className="w-full px-4 py-3 bg-white border-2 border-[#a2d6f9] rounded-lg text-black focus:outline-none focus:ring-2 focus:ring-[#fcf300] resize-none"
                        placeholder="Describe el contenido del nodo puente..."
                      />
                      <p className="text-[10px] text-black/40 mt-1">
                        Este texto se usará para generar relaciones automáticas con otras ideas.
                      </p>
                    </div>
                  )}
                  <div className="flex gap-3 pt-2">
                    <button
                      onClick={saveEdit}
                      disabled={saving}
                      className="flex-1 bg-[#fcf300] text-[#ffffff] font-bold py-2.5 px-6 rounded-lg border-2 border-transparent hover:bg-[#e76f51] disabled:opacity-50 transition-colors uppercase tracking-wide flex items-center justify-center gap-2"
                    >
                      {saving ? (
                        <>
                          <span className="w-4 h-4 border-2 border-[#ffffff] border-t-transparent rounded-full animate-spin"></span>
                          Guardando...
                        </>
                      ) : (
                        '✓ Guardar'
                      )}
                    </button>
                    <button
                      onClick={cancelEdit}
                      className="px-6 py-2.5 bg-[#072ac8] text-white font-bold rounded-lg border-2 border-transparent hover:bg-[#072ac8]/70 transition-colors"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Selection panel — only renders when nodes are selected */}
          {selectedNodesList.length > 0 && (
            <SelectionPanel
              selectedNodes={selectedNodesList}
              edgeData={edgeData}
              graphData={gd}
              onClear={clearSelection}
              removeNodeIds={selectedNodeIdsRef.current}
              onRemove={removeNodeSelection}
              onAddBridge={() => setShowBridgeModal(true)}
              onEditNode={startEditNode}
            />
          )}

          <div className="mt-4 flex flex-wrap gap-4 text-xs text-black/60">
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-4 h-4 rounded-full" style={{ background: '#a2d6f9' }}></span>
              Documento
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-full" style={{ background: '#a2d6f9' }}></span>
              Sección
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-full" style={{ background: '#a2d6f9' }}></span>
              Idea
            </div>
            <span className="opacity-50">|</span>
            <span>Click = seleccionar. Scroll = zoom. Drag = mover nodo.</span>
          </div>
        </div>
      )}

      {activeTab === 'bloques' && (
        <TabBloques graphData={filteredGd} docColorMap={docColorMap} setTab={setActiveTab} />
      )}

      {activeTab === 'texto' && (
        <TabTextos
          graphData={filteredGd}
          docColorMap={docColorMap}
          selectedModel={selectedModel}
          docIdMap={Object.fromEntries(
            filteredGd.nodes
              .filter(n => n.level === 'document' && n.db_id)
              .map(n => [n.document, n.db_id])
          )}
        />
      )}

      {activeTab === 'generacion' && (
        <TabGeneracion graphData={filteredGd} docColorMap={docColorMap} selectedModel={selectedModel} />
      )}

      </div>{/* end scrollable */}
    </div>
  )
}

function SelectionPanel({ selectedNodes, edgeData, graphData, onClear, removeNodeIds, onRemove, onAddBridge, onEditNode }) {
  const { existing, virtual } = edgeData

  const directConnections = useMemo(() => {
    if (selectedNodes.length !== 1 || !graphData) return []
    const nodeId = selectedNodes[0].id
    const conns = []
    graphData.edges.forEach(e => {
      const src = String(e.source.id || e.source)
      const tgt = String(e.target.id || e.target)
      if (src === String(nodeId) || tgt === String(nodeId)) {
        const otherId = src === String(nodeId) ? tgt : src
        const otherNode = graphData.nodes.find(n => String(n.id) === otherId)
        if (otherNode) {
          conns.push({ node: otherNode, edge: e, direction: src === String(nodeId) ? 'outgoing' : 'incoming' })
        }
      }
    })
    return conns
  }, [selectedNodes, graphData])

  return (
    <div className="mt-4 p-4 bg-[#eef5fb] border-2 border-[#ffc600]/40 rounded-lg shadow-lg">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="text-sm font-bold text-black">
            Nodos Seleccionados
          </h3>
          <p className="text-[10px] text-black/50">
            {selectedNodes.length} nodo{selectedNodes.length !== 1 ? 's' : ''} seleccionado{selectedNodes.length !== 1 ? 's' : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={onClear}
            className="px-3 py-1.5 bg-[#ffc600]/20 hover:bg-[#ffc600]/40 text-[#ffc600] text-xs rounded font-bold transition-colors border border-[#ffc600]/30"
          >
            Limpiar
          </button>
        </div>
      </div>

      {/* Selected nodes list */}
      <div className="space-y-2 mb-4 max-h-48 overflow-y-auto custom-scrollbar">
        {selectedNodes.map((node, idx) => (
          <div key={node.id} className="flex items-center gap-2 p-2.5 bg-[#eef5fb] rounded group hover:bg-[#eef5fb] transition-colors">
            <span className="text-black/40 font-bold text-xs w-5">{idx + 1}</span>
            <span className="flex-shrink-0 w-2.5 h-2.5 rounded-full shadow-sm" style={{
              background: node.level === 'document' ? '#ffc600' :
                node.level === 'section' ? '#072ac8' :
                  node.level === 'intermedio' ? '#1e96fc' : '#fcf300'
            }}></span>
            <div className="flex-1 min-w-0">
              <p className="text-black text-xs font-semibold truncate">{node.name}</p>
              <p className="text-[10px] text-black/40 capitalize">{node.level}</p>
            </div>
            <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
              {(node.level === 'document' || node.level === 'intermedio') && (
                <button
                  onClick={() => onEditNode(node)}
                  className="p-1 text-black hover:text-black transition-colors"
                  title={`Editar ${node.level === 'document' ? 'documento' : 'nodo intermedio'}`}
                >
                  ✏️
                </button>
              )}
              <button
                onClick={() => onRemove(removeNodeIds[idx])}
                className="p-1 text-[#ffc600] hover:text-[#ff6b6b] transition-colors"
                title="Quitar selección"
              >
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Connection stats */}
      {(existing.length > 0 || virtual.length > 0) && (
        <div className="grid grid-cols-2 gap-3 mb-4 text-xs">
          <div className="bg-[#072ac8]/10 border border-[#a2d6f9]/20 rounded p-2 text-center">
            <p className="text-lg font-bold text-[#072ac8]">{existing.length}</p>
            <p className="text-black/50 text-[10px]">Relaciones existentes</p>
          </div>
          <div className="bg-[#fcf300]/10 border border-[#fcf300]/20 rounded p-2 text-center">
            <p className="text-lg font-bold text-[#fcf300]">{virtual.length}</p>
            <p className="text-black/50 text-[10px]">Conexiones posibles</p>
          </div>
        </div>
      )}

      {/* Existing relationships */}
      {existing.length > 0 && (
        <div className="mb-4">
          <p className="text-xs font-bold text-[#072ac8] mb-2 flex items-center gap-1">
            <span>🔗</span> Relaciones Detectadas ({existing.length})
          </p>
          <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
            {existing.map((rel, idx) => {
              const srcNode = graphData.nodes.find(n => n.id === rel.source)
              const tgtNode = graphData.nodes.find(n => n.id === rel.target)
              return (
                <div key={idx} className="text-xs flex items-center gap-2 p-2 bg-[#072ac8]/10 border border-[#a2d6f9]/10 rounded hover:border-[#a2d6f9]/30 transition-colors">
                  <div className="flex-1 min-w-0">
                    <p className="text-black/80 truncate">{srcNode?.name || 'Desconocido'}</p>
                    <p className="text-black/50 truncate text-[10px]">→ {tgtNode?.name || 'Desconocido'}</p>
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="px-1.5 py-0.5 bg-[#fcf300]/20 text-[#fcf300] text-[10px] rounded font-bold">
                      {rel.confidence}%
                    </span>
                    <span className="text-[8px] text-black/30">confianza</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Missing connections (bridge suggestions) */}
      {virtual.length > 0 && (
        <div>
          <p className="text-xs font-bold text-[#fcf300] mb-2 flex items-center gap-1">
            <span>⚡</span> Conexiones Sugeridas ({virtual.length})
          </p>
          <p className="text-[10px] text-black/50 mb-2">
            Crea un nodo puente para conectar estas ideas relacionadas.
          </p>
          <div className="space-y-2">
            {virtual.slice(0, 5).map((ve, idx) => {
              const srcNode = graphData.nodes.find(n => n.id === ve.source)
              const tgtNode = graphData.nodes.find(n => n.id === ve.target)
              return (
                <div key={idx} className="text-xs flex items-center gap-2 p-2 bg-[#fcf300]/10 border border-[#fcf300]/20 rounded">
                  <div className="flex-1 min-w-0">
                    <p className="text-black/80 truncate">{srcNode?.name || 'Desconocido'}</p>
                    <p className="text-black/50 truncate text-[10px]">- -→ {tgtNode?.name || 'Desconocido'}</p>
                  </div>
                  <button
                    onClick={onAddBridge}
                    className="px-2 py-1 bg-emerald-500/80 hover:bg-emerald-400 text-black text-[10px] font-bold rounded transition-colors shadow-sm"
                    title="Crear nodo puente"
                  >
                    + Puente
                  </button>
                </div>
              )
            })}
            {virtual.length > 5 && (
              <p className="text-[10px] text-black/40 text-center">
                ... y {virtual.length - 5} más
              </p>
            )}
          </div>
        </div>
      )}

      {selectedNodes.length === 1 && directConnections.length > 0 && (
        <div className="mb-4 mt-2">
          <p className="text-xs font-bold text-[#fcf300] mb-2 flex items-center gap-1">
            <span>✨</span> Conexiones Directas ({directConnections.length})
          </p>
          <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
            {directConnections.map((conn, idx) => (
              <div key={idx} className="text-[10px] flex items-center justify-between p-2 bg-[#fcf300]/10 border border-[#fcf300]/20 rounded hover:border-[#fcf300]/40 transition-colors">
                <div className="flex-1 min-w-0 pr-2">
                  <p className="text-black/80 truncate font-semibold">{conn.node.name}</p>
                  <p className="text-black/40 uppercase text-[8px]">{conn.node.level} • {conn.direction === 'outgoing' ? 'Sale hacia' : 'Entra de'}</p>
                </div>
                {conn.edge.type !== 'hierarchy' && (
                  <span className="px-1.5 py-0.5 bg-[#fcf300]/20 text-[#fcf300] rounded font-bold whitespace-nowrap">
                    {conn.edge.type} {conn.edge.confidence ? `(${conn.edge.confidence}%)` : ''}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedNodes.length > 1 && existing.length === 0 && virtual.length === 0 && (
        <div className="text-center py-4">
          <p className="text-black/30 text-xs italic">
            Selecciona al menos 2 nodos para ver relaciones entre ellos
          </p>
        </div>
      )}

      {selectedNodes.length === 1 && directConnections.length === 0 && (
        <div className="text-center py-4">
          <p className="text-black/30 text-xs italic">
            Este nodo no tiene conexiones directas o visibles en estee nivel.
          </p>
        </div>
      )}

      {/* Bridge tip */}
      {virtual.length >= 2 && (
        <div className="mt-3 pt-3 border-t border-[#a2d6f9]/20">
          <p className="text-[10px] text-[#1e96fc]/70 flex items-start gap-1">
            <span>💡</span>
            <span>Puedes crear un solo nodo puente que conecte todos los nodos seleccionados a la vez.</span>
          </p>
        </div>
      )}
    </div>
  )
}

// Custom scrollbar styles (injected as a style tag)
const style = document.createElement('style')
style.textContent = `
  .custom-scrollbar::-webkit-scrollbar {
    width: 6px;
    height: 6px;
  }
  .custom-scrollbar::-webkit-scrollbar-track {
    background: rgba(26, 38, 54, 0.5);
    border-radius: 3px;
  }
  .custom-scrollbar::-webkit-scrollbar-thumb {
    background: rgba(7, 42, 200, 0.6);
    border-radius: 3px;
  }
  .custom-scrollbar::-webkit-scrollbar-thumb:hover {
    background: rgba(7, 42, 200, 0.8);
  }
`
document.head.appendChild(style)

function BridgeModal({ selectedIds, onClose, onSuccess }) {
  const [text, setText] = useState('')
  const [title, setTitle] = useState('')
  const [file, setFile] = useState(null)
  const [creating, setCreating] = useState(false)

  const handleSubmit = async () => {
    const formData = new FormData()
    formData.append('idea_ids', selectedIds.join(','))
    if (title && title.trim()) {
      formData.append('title', title.trim())
    }

    if (file) {
      formData.append('file', file)
    } else if (text.trim()) {
      formData.append('text', text)
    } else {
      alert('Escribe un texto o sube un archivo')
      return
    }

    setCreating(true)
    try {
      const res = await fetch(`${API}/bridge`, {
        method: 'POST',
        body: formData,
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        alert(err.detail || 'Error creando el nodo intermedio')
        return
      }

      onSuccess()
    } catch (err) {
      alert('Error de red: ' + err.message)
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onClose}>
      <div
        className="bg-[#eef5fb] rounded-xl p-6 sm:p-8 max-w-lg w-full mx-4 shadow-2xl border-2 border-[#fcf300]/30"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-xl font-bold text-[#fcf300] mb-2">
          Nodo intermedio
        </h3>
        <p className="text-sm text-black/60 mb-4">
          Se conectar&aacute; como puente entre {selectedIds.length} nodos seleccionados
        </p>

        <div className="space-y-4">
          {/* Title input */}
          <div>
            <label className="block text-sm font-medium text-black mb-1">
              Título:
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Título del nodo puente (opcional)"
              className="w-full px-4 py-2 bg-[#eef5fb] border-2 border-[#a2d6f9] rounded-lg text-black placeholder-[#a2d6f9]/30 focus:outline-none focus:ring-2 focus:ring-[#fcf300] focus:border-[#fcf300]"
            />
          </div>

          {/* Text input */}
          <div>
            <label className="block text-sm font-medium text-black mb-1">
              Texto del nodo intermedio
            </label>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Describe el concepto puente..."
              className="w-full px-4 py-3 bg-white border-2 border-[#a2d6f9] rounded-lg text-black placeholder-[#a2d6f9]/30 focus:outline-none focus:ring-2 focus:ring-[#fcf300] focus:border-[#fcf300] resize-none"
              rows={4}
            />
          </div>

          <div className="flex items-center gap-3 text-black/40 text-sm">
            <span className="flex-1 h-px bg-[#072ac8]/30"></span>
            o
            <span className="flex-1 h-px bg-[#072ac8]/30"></span>
          </div>

          {/* File upload */}
          <div>
            <label className="block text-sm font-medium text-black mb-1">
              Sube un archivo (.txt o .pdf)
            </label>
            <input
              type="file"
              accept=".txt,.pdf"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="w-full px-4 py-3 bg-white border-2 border-[#a2d6f9] rounded-lg text-black file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:bg-[#fcf300]/70 file:text-black file:font-bold hover:file:bg-[#fcf300] hover:file:text-[#ffffff] file:cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#fcf300] focus:ring-offset-2 focus:ring-offset-[#ffffff]"
            />
            {file && (
              <p className="text-sm text-[#fcf300]/80 mt-1">
                Archivo: {file.name} ({Math.round(file.size / 1024)} KB)
              </p>
            )}
          </div>

          {/* Actions */}
          <div className="flex gap-3 pt-2">
            <button
              onClick={handleSubmit}
              disabled={creating}
              className="flex-1 bg-[#fcf300] text-[#ffffff] font-bold py-2.5 px-6 rounded-lg border-2 border-transparent hover:bg-[#e76f51] disabled:opacity-50 transition-colors uppercase tracking-wide"
            >
              {creating ? 'Creando...' : 'Crear puente'}
            </button>
            <button
              onClick={onClose}
              className="px-6 py-2.5 bg-[#072ac8] text-white font-bold rounded-lg border-2 border-transparent hover:bg-[#072ac8]/70 transition-colors"
            >
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}


function TabBloques({ graphData, docColorMap, setTab }) {
  const docStats = useMemo(() => {
    const stats = {}
    graphData.nodes.forEach(n => {
      const docName = n.document || 'Desconocido'
      if (!stats[docName]) {
        stats[docName] = { name: docName, ideas: 0, sections: 0, crossLinks: {} }
      }
      if (n.level === 'section') stats[docName].sections++
      if (n.level === 'idea') stats[docName].ideas++
    })

    graphData.edges.forEach(e => {
      if (e.type !== 'hierarchy') {
        const srcId = typeof e.source === 'object' ? e.source.id : e.source
        const tgtId = typeof e.target === 'object' ? e.target.id : e.target
        const src = graphData.nodes.find(n => n.id === srcId)
        const tgt = graphData.nodes.find(n => n.id === tgtId)

        if (src && tgt && src.document && tgt.document && src.document !== tgt.document) {
          const sDoc = src.document
          const tDoc = tgt.document

          if (!stats[sDoc].crossLinks[tDoc]) stats[sDoc].crossLinks[tDoc] = []
          stats[sDoc].crossLinks[tDoc].push({ node: src, otherNode: tgt, edge: e, direction: 'out' })

          if (!stats[tDoc].crossLinks[sDoc]) stats[tDoc].crossLinks[sDoc] = []
          stats[tDoc].crossLinks[sDoc].push({ node: tgt, otherNode: src, edge: e, direction: 'in' })
        }
      }
    })
    return Object.values(stats)
  }, [graphData])

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-6 animate-in fade-in duration-300">
      {docStats.map(stat => (
        <div key={stat.name} className="bg-[#eef5fb] rounded-xl border-t-4 shadow-md flex flex-col overflow-hidden" style={{ borderColor: docColorMap[stat.name] || '#072ac8' }}>
          <div className="p-5 flex-1">
            <h3 className="font-bold text-lg text-black mb-3 line-clamp-2" title={stat.name}>{stat.name}</h3>

            <div className="flex gap-4 mb-4">
              <div className="bg-[#eef5fb] rounded px-3 py-2 flex-1 text-center">
                <p className="text-2xl font-bold" style={{ color: docColorMap[stat.name] || '#a2d6f9' }}>{stat.sections}</p>
                <p className="text-[10px] uppercase text-black/60 mt-1">Secciones</p>
              </div>
              <div className="bg-[#eef5fb] rounded px-3 py-2 flex-1 text-center">
                <p className="text-2xl font-bold" style={{ color: docColorMap[stat.name] || '#fcf300' }}>{stat.ideas}</p>
                <p className="text-[10px] uppercase text-black/60 mt-1">Ideas</p>
              </div>
            </div>

            <div className="pt-4 border-t border-[#a2d6f9]/20 relative">
              <h4 className="text-sm font-bold text-black mb-3 flex items-center justify-between">
                <span>Relaciones con otros grafos</span>
                <span className="bg-[#eef5fb] px-2 py-0.5 rounded-full text-xs">{Object.keys(stat.crossLinks).length}</span>
              </h4>

              {Object.keys(stat.crossLinks).length === 0 ? (
                <p className="text-xs text-black/40 italic text-center py-4">Sin enlaces externos detectados</p>
              ) : (
                <div className="space-y-3 max-h-48 overflow-y-auto custom-scrollbar pr-2">
                  {Object.entries(stat.crossLinks).map(([otherDoc, links]) => (
                    <div key={otherDoc} className="bg-[#eef5fb] rounded p-3 text-xs border border-[#a2d6f9]/10">
                      <p className="font-bold text-black line-clamp-1 mb-2" style={{ color: docColorMap[otherDoc] || '#000000' }}>
                        🔗 {otherDoc}
                      </p>
                      <div className="space-y-1.5 pl-2 border-l border-[#a2d6f9]/30">
                        {links.slice(0, 3).map((l, i) => (
                          <div key={i} className="flex flex-col gap-0.5">
                            <span className="text-black/80 line-clamp-1 truncate" title={l.node.name}>De: {l.node.name}</span>
                            <span className="text-[10px] text-black/50 truncate" title={l.otherNode.name}>Hacia: {l.otherNode.name} {l.edge.confidence ? `(${l.edge.confidence}%)` : ''}</span>
                          </div>
                        ))}
                        {links.length > 3 && (
                          <p className="text-[9px] text-[#1e96fc] pt-1">+{links.length - 3} conexiones más...</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="bg-[#eef5fb] p-3 text-center border-t border-[#a2d6f9]/20">
            <button
              onClick={() => setTab('grafo')}
              className="text-xs font-bold text-black hover:text-black transition-colors"
            >
              Ver en el grafo →
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

function TabTextos({ graphData, docColorMap, docIdMap = {}, selectedModel }) {
  const [collapsedDocs, setCollapsedDocs] = useState(new Set())
  // reprocess state per doc: { [docName]: { open, prompt, loading, result, error } }
  const [reprocessState, setReprocessState] = useState({})

  const toggleDoc = (name) => {
    setCollapsedDocs(prev => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const openReprocess = (docName) => {
    setReprocessState(prev => ({
      ...prev,
      [docName]: { open: true, prompt: '', loading: false, result: null, error: null }
    }))
  }

  const closeReprocess = (docName) => {
    setReprocessState(prev => ({ ...prev, [docName]: { ...prev[docName], open: false } }))
  }

  const setPrompt = (docName, val) => {
    setReprocessState(prev => ({ ...prev, [docName]: { ...prev[docName], prompt: val } }))
  }

  const handleReprocess = async (docName) => {
    const docId = docIdMap[docName]
    if (!docId) return alert('No se encontró el ID del documento. Asegúrate de que el documento esté cargado.')
    const state = reprocessState[docName] || {}

    setReprocessState(prev => ({ ...prev, [docName]: { ...prev[docName], loading: true, result: null, error: null } }))

    try {
      const res = await fetch(`${API}/api/documents/${docId}/reprocess`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: state.prompt || '',
          llm_model: selectedModel || 'google/gemini-2.5-flash'
        })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Error en el servidor')

      setReprocessState(prev => ({
        ...prev,
        [docName]: { ...prev[docName], loading: false, result: data, error: null }
      }))
    } catch (e) {
      setReprocessState(prev => ({
        ...prev,
        [docName]: { ...prev[docName], loading: false, error: e.message }
      }))
    }
  }

  const docs = useMemo(() => {
    const docsMap = {}
    graphData.nodes.forEach(n => {
      const docName = n.document || 'Desconocido'
      if (!docsMap[docName]) docsMap[docName] = { name: docName, color: docColorMap[docName] || '#072ac8', sections: {} }

      if (n.level === 'section') {
        docsMap[docName].sections[n.name] = { ...n, ideas: [] }
      }
    })

    graphData.nodes.forEach(n => {
      if (n.level === 'idea') {
        const docName = n.document || 'Desconocido'
        const secName = n.section || 'General'
        if (!docsMap[docName].sections[secName]) {
          docsMap[docName].sections[secName] = { name: secName, level: 'section', content: '', ideas: [] }
        }
        docsMap[docName].sections[secName].ideas.push(n)
      }
    })

    return Object.values(docsMap)
  }, [graphData, docColorMap])

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {docs.map(doc => {
        const sections = Object.values(doc.sections)
        if (sections.length === 0) return null

        const rp = reprocessState[doc.name] || {}

        return (
          <div key={doc.name} className="bg-[#eef5fb] rounded-xl border border-[#a2d6f9]/30 overflow-hidden">
            {/* Doc header */}
            <div
              className="bg-[#eef5fb] px-6 py-4 border-b-2 flex items-center justify-between"
              style={{ borderColor: doc.color }}
            >
              <div
                className="flex-1 flex items-center gap-3 cursor-pointer hover:opacity-80 transition-opacity"
                onClick={() => toggleDoc(doc.name)}
              >
                <span className="text-xl text-black">{collapsedDocs.has(doc.name) ? '⊕' : '⊖'}</span>
                <div>
                  <h2 className="text-xl font-bold text-black">{doc.name}</h2>
                  <p className="text-xs text-black/60 mt-0.5">{sections.length} secciones analizadas</p>
                </div>
              </div>

              {/* Reprocesar button */}
              <button
                onClick={() => rp.open ? closeReprocess(doc.name) : openReprocess(doc.name)}
                className={`ml-4 px-4 py-2 text-xs font-bold rounded-lg border-2 transition-all shrink-0 ${
                  rp.open
                    ? 'bg-[#fcf300]/20 border-[#fcf300] text-[#fcf300]'
                    : 'bg-[#072ac8]/10 border-[#a2d6f9]/40 text-black hover:border-[#fcf300]/60 hover:text-[#fcf300] hover:bg-[#fcf300]/10'
                }`}
              >
                {rp.open ? '✕ Cancelar' : '🔄 Reprocesar'}
              </button>
            </div>

            {/* Reprocess panel */}
            {rp.open && (
              <div className="p-5 bg-[#eef5fb] border-b border-[#a2d6f9]/20 animate-in slide-in-from-top-2 duration-200">
                <p className="text-xs text-black/70 mb-3">
                  <strong className="text-[#fcf300]">Instrucciones opcionales</strong> — Deja vacío para un análisis estándar, o describe qué enfoque quieres (ej. "enfócate en las reglas disciplinarias", "extrae solo los procesos académicos").
                </p>
                <textarea
                  rows={3}
                  value={rp.prompt || ''}
                  onChange={e => setPrompt(doc.name, e.target.value)}
                  placeholder="ej. Enfócate en las obligaciones del alumno y extrae cada regla como una idea separada..."
                  className="w-full bg-[#eef5fb] border border-[#a2d6f9]/40 rounded-lg px-4 py-3 text-sm text-black placeholder-[#a2d6f9]/30 focus:outline-none focus:border-[#fcf300]/60 resize-none transition-colors"
                />
                <div className="flex items-center gap-3 mt-3">
                  <button
                    onClick={() => handleReprocess(doc.name)}
                    disabled={rp.loading}
                    className="px-5 py-2 bg-[#fcf300] text-[#ffffff] font-bold text-sm rounded-lg hover:bg-[#e76f51] disabled:opacity-50 transition-all flex items-center gap-2"
                  >
                    {rp.loading ? (
                      <>
                        <span className="w-4 h-4 border-2 border-[#ffffff]/30 border-t-[#ffffff] rounded-full animate-spin" />
                        Reprocesando...
                      </>
                    ) : (
                      '🚀 Enviar al LLM'
                    )}
                  </button>
                  {rp.error && (
                    <p className="text-xs text-[#ffc600] flex-1">⚠️ {rp.error}</p>
                  )}
                  {rp.result && !rp.loading && (
                    <p className="text-xs text-[#1e96fc] flex-1">
                      ✅ Reprocesado: <strong>{rp.result.ideas_count}</strong> ideas generadas. <span className="text-black/40">Recarga el grafo para ver los cambios.</span>
                    </p>
                  )}
                </div>

                {/* Live preview of new analysis */}
                {rp.result && (
                  <div className="mt-4 p-4 bg-[#eef5fb] rounded-xl border border-[#1e96fc]/20 space-y-3 animate-in fade-in duration-300">
                    <h4 className="text-sm font-bold text-[#1e96fc]">✨ Nuevo análisis generado</h4>
                    <div>
                      <span className="text-[10px] text-black/40 uppercase tracking-wider">Título</span>
                      <p className="text-sm font-semibold text-black mt-0.5">{rp.result.heading}</p>
                    </div>
                    <div>
                      <span className="text-[10px] text-black/40 uppercase tracking-wider">Resumen</span>
                      <p className="text-xs text-black/80 mt-0.5 leading-relaxed">{rp.result.summary}</p>
                    </div>
                    <div>
                      <span className="text-[10px] text-black/40 uppercase tracking-wider">Ideas extraídas</span>
                      <ul className="mt-1.5 space-y-1">
                        {rp.result.ideas?.map((idea, i) => (
                          <li key={i} className="text-xs text-black/70 flex items-start gap-2">
                            <span className="text-[#1e96fc] shrink-0 mt-0.5">▸</span>{idea}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {rp.result.tags?.map(tag => (
                        <span key={tag} className="text-[9px] bg-[#072ac8]/20 text-white border border-[#a2d6f9]/30 px-2 py-0.5 rounded-full">{tag}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Sections */}
            {!collapsedDocs.has(doc.name) && (
              <div className="p-6 space-y-8 animate-in slide-in-from-top-2 duration-300">
                {sections.map((sec, idx) => (
                  <div key={idx} className="flex flex-col xl:flex-row gap-6 relative">
                    <div className="absolute -left-6 top-0 bottom-0 w-1 bg-[#072ac8]/20"></div>

                    {/* Text Content */}
                    <div className="flex-1 xl:max-w-[60%]">
                      <h4 className="text-base font-bold text-black mb-3 flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: doc.color }}></span>
                        {sec.name}
                      </h4>
                      <div className="bg-[#eef5fb] p-4 rounded-lg text-sm text-black/90 leading-relaxed max-h-60 overflow-y-auto custom-scrollbar font-serif shadow-inner">
                        {sec.content && sec.content.trim() ? sec.content.split('\n').map((para, i) => (
                          <p key={i} className="mb-2 last:mb-0">{para || '\u00A0'}</p>
                        )) : (
                          <div className="space-y-2">
                            <p className="italic opacity-50 text-xs">Análisis generado por IA (Sin texto fuente original)</p>
                            {sec.ideas.length > 0 && <p className="text-xs text-black/70">Esta sección se compone de {sec.ideas.length} conceptos extraídos visualmente o por contexto.</p>}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Extracted Ideas */}
                    <div className="flex-1">
                      <h5 className="text-xs font-bold text-[#fcf300] mb-3 uppercase tracking-wider">
                        Ideas principales extraídas ({sec.ideas.length})
                      </h5>
                      {sec.ideas.length > 0 ? (
                        <div className="grid gap-3 max-h-60 overflow-y-auto pr-2 custom-scrollbar">
                          {sec.ideas.map(idea => (
                            <div key={idea.id} className="bg-[#eef5fb] border border-[#fcf300]/20 rounded-lg p-3 hover:border-[#fcf300]/50 transition-colors">
                              <p className="text-sm font-semibold text-black mb-2">{idea.name}</p>
                              {idea.tags && idea.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {idea.tags.map(tag => (
                                    <span key={tag} className="px-2 py-0.5 bg-[#072ac8]/20 text-white text-[10px] rounded border border-[#a2d6f9]/20">
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-black/40 italic">No se extrajeron ideas atómicas de esta sección.</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}


function TabGeneracion({ graphData, docColorMap, selectedModel }) {
  const [selectedNodes, setSelectedNodes] = useState(new Set())
  const [instructions, setInstructions] = useState('')
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [exportingPDF, setExportingPDF] = useState(false)
  const [exportingPPT, setExportingPPT] = useState(false)
  const [results, setResults] = useState(null)

  const tree = useMemo(() => {
    const docsMap = {}
    graphData.nodes.forEach(n => {
      const docName = n.document || 'Varios'
      if (!docsMap[docName]) {
        // Fallback docId
        let docId = n.id
        if (n.db_id && n.level === 'document') docId = `doc_${n.db_id}`
        else docId = `doc_virtual_${docName}`
        docsMap[docName] = { name: docName, id: docId, sections: [], color: docColorMap[docName] || '#072ac8' }
      }
      if (n.level === 'section') {
        docsMap[docName].sections.push(n)
      }
    })
    return Object.values(docsMap)
  }, [graphData, docColorMap])

  const toggleSelection = (id) => {
    const newSel = new Set(selectedNodes)
    if (newSel.has(id)) newSel.delete(id)
    else newSel.add(id)
    setSelectedNodes(newSel)
  }

  const handleGenerate = async () => {
    if (selectedNodes.size === 0) return alert("Selecciona al menos un nodo de contexto.")
    if (!instructions.trim()) return alert("Por favor ingresa instrucciones para la IA.")

    setGenerating(true)
    setResults(null)
    try {
      const res = await fetch(`${API}/api/generate-insight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selected_node_ids: Array.from(selectedNodes),
          instructions: instructions,
          llm_model: selectedModel
        })
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.detail || 'Error de red')
      }
      const data = await res.json()
      setResults(data)
    } catch (e) {
      alert("Error: " + e.message)
    } finally {
      setGenerating(false)
    }
  }

  const handleSave = async () => {
    if (!results) return
    setSaving(true)
    try {
      const title = prompt("Asigna un nombre para este nuevo recurso:", "Análisis Combinado")
      if (!title) return setSaving(false)

      const res = await fetch(`${API}/api/insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title,
          content: results.report + '\n\n' + (results.new_ideas?.map(i => `- ${i.main_idea}`).join('\n') || ''),
          prompt: instructions,
          model_used: selectedModel,
          context_nodes: Array.from(selectedNodes)
        })
      })
      if (!res.ok) throw new Error("Error al guardar")
      alert("Análisis guardado exitosamente. Lo encontrarás en la barra lateral izquierda bajo 'Mis Análisis'.")
      // We don't need to reload because it's managed separately now
    } catch (e) {
      alert(e.message)
    } finally {
      setSaving(false)
    }
  }
  const handleExportPDF = async () => {
    if (!results) return
    setExportingPDF(true)
    try {
      const res = await fetch(`${API}/api/generate-synthesis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selected_node_ids: Array.from(selectedNodes),
          instructions: instructions,
          insight_result: results.report,
          llm_model: selectedModel
        })
      })
      if (!res.ok) throw new Error("Error al generar la síntesis PDF en el servidor")
      const data = await res.json()
      
      const pdfContainer = document.createElement('div')
      pdfContainer.innerHTML = `
        <div style="font-family: Arial, sans-serif; padding: 40px; color: #000000;">
          <h1 style="color: #ffc600; border-bottom: 2px solid #072ac8; padding-bottom: 10px;">Síntesis Dinámica</h1>
          <div style="margin-top: 20px; line-height: 1.6;">
            ${data.report.replace(/^# (.*$)/gim, '<h1 style="color: #000000;">$1</h1>')
                       .replace(/^## (.*$)/gim, '<h2 style="color: #072ac8; margin-top: 25px;">$1</h2>')
                       .replace(/^### (.*$)/gim, '<h3 style="color: #2a9d8f;">$1</h3>')
                       .replace(/\*\*(.*)\*\*/gim, '<strong>$1</strong>')
                       .replace(/^\* (.*$)/gim, '<li style="margin-left: 20px;">$1</li>')
                       .replace(/^- (.*$)/gim, '<li style="margin-left: 20px;">$1</li>')
                       .replace(/\n\n/g, '<br/><br/>')}
          </div>
        </div>
      `
      
      const opt = {
        margin:       10,
        filename:     'Sintesis_Documental.pdf',
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2 },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
      }
      
      await html2pdf().set(opt).from(pdfContainer).save()
    } catch(e) {
      alert(e.message)
    } finally {
      setExportingPDF(false)
    }
  }

  const handleExportPPT = async () => {
    if (!results) return
    setExportingPPT(true)
    try {
      const res = await fetch(`${API}/api/generate-presentation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selected_node_ids: Array.from(selectedNodes),
          instructions: instructions,
          insight_result: results.report,
          llm_model: selectedModel
        })
      })
      if (!res.ok) throw new Error("Error al generar la presentación en el servidor")
      const pptData = await res.json()
      
      const pres = new pptxgen()
      pres.layout = 'LAYOUT_16x9'
      pres.defineSlideMaster({
        title: 'MASTER_SLIDE',
        background: { color: '1d3557' },
        objects: [
          { rect: { x: 0, y: 0, w: '100%', h: 0.75, fill: { color: '2a3748' } } },
          { text: { text: 'Populis Analytics', options: { x: 0.5, y: 0.1, w: 3, h: 0.5, color: 'a8dadc', fontSize: 14, bold: true } } }
        ]
      })

      const slideTitle = pres.addSlide('MASTER_SLIDE')
      slideTitle.addText(pptData.presentation_title || 'Presentación Analítica', {
        x: 1, y: 2.5, w: '80%', h: 1.5,
        fontSize: 44, color: 'f1faee', bold: true, align: 'center'
      })
      
      if (pptData.slides && Array.isArray(pptData.slides)) {
        pptData.slides.forEach(s => {
          const slide = pres.addSlide('MASTER_SLIDE')
          slide.addText(s.title || 'Diapositiva', {
            x: 0.5, y: 0.8, w: '90%', h: 0.8,
            fontSize: 32, color: 'f4a261', bold: true
          })
          
          if (s.bullet_points && Array.isArray(s.bullet_points)) {
            const points = s.bullet_points.map(pt => ({ text: pt, options: { bullet: true } }))
            slide.addText(points, {
              x: 0.8, y: 2.0, w: '85%', h: 3,
              fontSize: 20, color: 'f1faee', valign: 'top', lineSpacing: 36
            })
          }
        })
      }

      await pres.writeFile({ fileName: 'Presentacion_Analitica.pptx' })
    } catch(e) {
      alert(e.message)
    } finally {
      setExportingPPT(false)
    }
  }

  return (
    <div className="flex flex-col lg:flex-row gap-6 animate-in fade-in duration-300 h-full">
      {/* Columna Izquierda: Contexto y Formulario */}
      <div className="w-full lg:w-[400px] flex flex-col gap-4">
        <div className="bg-[#eef5fb] rounded-xl p-5 border border-[#a2d6f9]/30 flex-1 flex flex-col overflow-hidden">
          <h3 className="text-sm font-bold text-[#fcf300] mb-2 flex items-center gap-2">
            <span>📚</span> 1. Selecciona el Contexto
          </h3>
          <p className="text-[10px] text-black/60 mb-3">Marca los documentos o secciones que la IA debe leer.</p>

          <div className="flex-1 overflow-y-auto custom-scrollbar pr-2 space-y-3 mb-4 max-h-[300px]">
            {tree.map(doc => (
              <div key={doc.id} className="bg-[#eef5fb] p-2 rounded border border-[#a2d6f9]/20">
                <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer mb-2">
                  <input
                    type="checkbox"
                    checked={selectedNodes.has(doc.id)}
                    onChange={() => toggleSelection(doc.id)}
                    className="rounded border-[#a2d6f9] text-[#fcf300] focus:ring-[#fcf300] bg-[#eef5fb]"
                  />
                  <span style={{ color: doc.color }}>{doc.name}</span>
                </label>
                {doc.sections.length > 0 && (
                  <div className="pl-6 space-y-1">
                    {doc.sections.map(sec => (
                      <label key={sec.id} className="flex items-center gap-2 text-xs cursor-pointer hover:bg-[#072ac8]/10 p-1 rounded">
                        <input
                          type="checkbox"
                          checked={selectedNodes.has(sec.id)}
                          onChange={() => toggleSelection(sec.id)}
                          className="rounded border-[#a2d6f9]/50 text-[#1e96fc] focus:ring-[#1e96fc] bg-[#eef5fb]"
                        />
                        <span className="text-black/80 truncate" title={sec.name}>{sec.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <h3 className="text-sm font-bold text-[#fcf300] mb-2 flex items-center gap-2">
            <span>🎯</span> 2. Instrucciones Generales
          </h3>
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Ej. Compara las métricas financieras de ambos reportes y genera un gráfico de rendimiento."
            className="w-full px-3 py-2 bg-[#eef5fb] border-2 border-[#a2d6f9]/40 rounded-lg text-sm text-black focus:outline-none focus:border-[#fcf300] resize-none h-28"
          />

          <button
            onClick={handleGenerate}
            disabled={generating || selectedNodes.size === 0}
            className="mt-4 w-full bg-[#fcf300] hover:bg-[#e76f51] disabled:bg-[#fcf300]/20 disabled:text-[#ffffff]/40 text-[#ffffff] font-bold py-3 px-4 rounded-lg transition-colors uppercase tracking-wide flex justify-center items-center gap-2"
          >
            {generating ? (
              <><span className="w-4 h-4 border-2 border-[#ffffff] border-t-transparent rounded-full animate-spin"></span> Pensando...</>
            ) : 'Generar Insight'}
          </button>
        </div>
      </div>

      {/* Columna Derecha: Resultados */}
      <div className="flex-1 bg-[#eef5fb] rounded-xl p-6 border border-[#a2d6f9]/30 overflow-y-auto custom-scrollbar min-h-[500px]">
        {!results && !generating && (
          <div className="h-full flex flex-col items-center justify-center text-black/30 text-center">
            <span className="text-6xl mb-4">🚀</span>
            <p className="font-bold text-lg">El Motor IA está listo</p>
            <p className="text-sm max-w-sm mt-2">Selecciona contexto, proporciona instrucciones y cruza información entre documentos para descubrir nuevos Insights numéricos y lógicos.</p>
          </div>
        )}

        {generating && (
          <div className="h-full flex flex-col items-center justify-center text-black/50">
            <div className="w-16 h-16 border-4 border-[#fcf300]/20 border-t-[#fcf300] rounded-full animate-spin mb-4"></div>
            <p className="animate-pulse">Analizando secciones seleccionadas...</p>
          </div>
        )}

        {results && (
          <div className="space-y-8 animate-in slide-in-from-bottom-4 duration-500">
            <div className="flex flex-wrap items-center gap-2 border-b border-[#a2d6f9]/30 pb-4 mb-4">
              <h2 className="text-xl font-bold text-black flex-1 min-w-[200px]">Reporte Analítico</h2>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleExportPDF}
                  disabled={exportingPDF}
                  className="flex items-center gap-2 px-3 py-1.5 bg-[#ffc600]/20 hover:bg-[#ffc600] text-[#ffb4a2] hover:text-black border border-[#ffc600]/40 rounded-lg text-xs font-bold transition-all shadow"
                >
                  {exportingPDF ? 'Generando...' : '📄 Generar Síntesis PDF'}
                </button>

                <button
                  onClick={handleExportPPT}
                  disabled={exportingPPT}
                  className="flex items-center gap-2 px-3 py-1.5 bg-[#fcf300]/20 hover:bg-[#fcf300] text-[#fcf300] hover:text-[#ffffff] border border-[#fcf300]/40 rounded-lg text-xs font-bold transition-all shadow"
                >
                  {exportingPPT ? 'Armando...' : '📊 Generar Presentación'}
                </button>

                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="flex items-center gap-2 px-3 py-1.5 bg-[#1e96fc]/20 hover:bg-[#1e96fc] text-[#1e96fc] hover:text-[#ffffff] border border-[#1e96fc]/40 rounded-lg text-xs font-bold transition-all shadow"
                >
                  {saving ? 'Guardando...' : '💾 Guardar Recurso'}
                </button>
              </div>
            </div>

            <div>
              <div className="prose prose-invert prose-sm max-w-none text-black leading-relaxed">
                {results.report.split('\n').map((line, i) => (
                  <p key={i} className="mb-2">{line}</p>
                ))}
              </div>
            </div>

            {/* Chart (if any) */}
            {results.chart && results.chart.data && (
              <div className="bg-[#eef5fb] p-4 rounded-xl border border-[#a2d6f9]/30 shadow-lg">
                <h3 className="text-sm font-bold text-[#fcf300] mb-4 text-center">Visualización de Datos Numéricos</h3>
                <div className="h-[300px] w-full">
                  <ResponsiveContainer>
                    {results.chart.type === 'bar' ? (
                      <BarChart data={results.chart.data} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#072ac8" opacity={0.2} />
                        <XAxis dataKey="name" stroke="#a2d6f9" fontSize={11} />
                        <YAxis stroke="#a2d6f9" fontSize={11} />
                        <RechartsTooltip contentStyle={{ backgroundColor: '#ffffff', borderColor: '#072ac8' }} />
                        <Legend />
                        <Bar dataKey="value" name={results.chart.y_label || 'Valor'} fill="#fcf300" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    ) : results.chart.type === 'pie' ? (
                      <PieChart>
                        <Pie data={results.chart.data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={100} label>
                          {results.chart.data.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={['#ffc600', '#072ac8', '#1e96fc', '#fcf300'][index % 4]} />
                          ))}
                        </Pie>
                        <RechartsTooltip />
                        <Legend />
                      </PieChart>
                    ) : (
                      <LineChart data={results.chart.data} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#072ac8" opacity={0.2} />
                        <XAxis dataKey="name" stroke="#a2d6f9" fontSize={11} />
                        <YAxis stroke="#a2d6f9" fontSize={11} />
                        <RechartsTooltip contentStyle={{ backgroundColor: '#ffffff', borderColor: '#072ac8' }} />
                        <Legend />
                        <Line type="monotone" dataKey="value" name={results.chart.y_label || 'Valor'} stroke="#1e96fc" strokeWidth={3} dot={{ r: 4 }} />
                      </LineChart>
                    )}
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* New Ideas */}
            {results.new_ideas && results.new_ideas.length > 0 && (
              <div>
                <h3 className="text-sm font-bold text-[#1e96fc] mb-3">🧩 Conceptos Destilados (Nuevos)</h3>
                <div className="grid gap-3">
                  {results.new_ideas.map((idea, idx) => (
                    <div key={idx} className="bg-[#eef5fb] rounded p-3 border-l-2 border-[#1e96fc]">
                      <p className="font-bold text-sm text-black">{idea.title}</p>
                      <p className="text-xs text-black/80 mt-1">{idea.content}</p>
                      {idea.tags && (
                        <div className="flex gap-1.5 mt-2">
                          {idea.tags.map(tag => (
                            <span key={tag} className="px-1.5 py-0.5 bg-[#1e96fc]/20 text-[#1e96fc] text-[9px] uppercase rounded">
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

          </div>
        )}
      </div>
    </div>
  )
}

function TabDocumentos({ documents, hiddenDocuments, onDelete, onHide, onEditFilename, onSaveBridge }) {
  const [editingDocId, setEditingDocId] = useState(null)
  const [editFilename, setEditFilename] = useState('')
  const [editBridgeTitle, setEditBridgeTitle] = useState('')
  const [editBridgeContent, setEditBridgeContent] = useState('')
  const [viewingDoc, setViewingDoc] = useState(null)
  const [viewTab, setViewTab] = useState('original') // 'original' or 'ia'

  const baseColors = ['#ffc600', '#2a9d8f', '#072ac8', '#e9c46a', '#fcf300', '#ffffff', '#a2d6f9', '#b5838d', '#1e96fc', '#ffb4a2'];

  return (
    <div className="flex flex-col gap-4 animate-in fade-in duration-300">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-bold text-[#fcf300] uppercase tracking-widest">Inventario de Objetos de Conocimiento</h3>
        <span className="text-xs text-black/40">{documents.length} recursos totales</span>
      </div>
      {documents.length === 0 ? (
        <div className="bg-[#eef5fb] rounded-xl p-12 text-center border-2 border-dashed border-[#a2d6f9]/20">
          <p className="text-black/50 text-lg">No hay documentos procesados todavía. ¡Usa el panel de la izquierda para subir uno!</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 gap-4 overflow-y-auto max-h-[calc(100vh-280px)] pr-2 custom-scrollbar">
          {documents.map((doc) => {
            const docColor = doc.filename === '__bridge__' ? '#1e96fc' : baseColors[doc.id % baseColors.length];
            return (
              <div
                key={doc.id}
                className={`bg-white rounded-xl p-5 border-l-4 transition-all hover:bg-white flex flex-col ${hiddenDocuments.has(doc.id) ? 'opacity-40 grayscale-[0.5]' : ''
                  }`}
                style={{ borderLeftColor: docColor }}
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="min-w-0 pr-2">
                    <h3 className="text-sm font-bold truncate flex items-center gap-2" style={{ color: docColor }}>
                      {doc.filename.startsWith('🤖') ? '🧠' : doc.filename === '__bridge__' ? '🔗' : '📄'}
                      {doc.filename === '__bridge__' ? (
                        doc.sections?.[0]?.ideas?.[0]?.main_idea || 'Nodo puente'
                      ) : doc.filename}
                    </h3>
                    {doc.created_at && (
                      <p className="text-[10px] text-black/40 mt-1">
                        {new Date(doc.created_at).toLocaleString('es')}
                      </p>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded text-[8px] font-bold uppercase bg-[#eef5fb] text-black border border-[#a2d6f9]/20">
                    {doc.status}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 mt-auto pt-4 border-t border-[#a2d6f9]/10">
                  {editingDocId === doc.id ? (
                    <div className="w-full space-y-2">
                      <input
                        className="w-full bg-[#eef5fb] border border-[#a2d6f9] rounded px-2 py-1 text-xs text-black"
                        value={doc.filename === '__bridge__' ? editBridgeTitle : editFilename}
                        onChange={(e) => doc.filename === '__bridge__' ? setEditBridgeTitle(e.target.value) : setEditFilename(e.target.value)}
                      />
                      {doc.filename === '__bridge__' && (
                        <textarea
                          className="w-full bg-[#eef5fb] border border-[#a2d6f9] rounded px-2 py-1 text-xs text-black"
                          value={editBridgeContent}
                          onChange={(e) => setEditBridgeContent(e.target.value)}
                        />
                      )}
                      <div className="flex gap-2">
                        <button className="px-2 py-1 bg-[#1e96fc] text-[#ffffff] text-[10px] font-bold rounded" onClick={() => {
                          if (doc.filename === '__bridge__') {
                            onSaveBridge(doc.id, editBridgeTitle, editBridgeContent)
                          } else {
                            onEditFilename(doc.id, editFilename)
                          }
                          setEditingDocId(null)
                        }}>Guardar</button>
                        <button className="px-2 py-1 bg-[#072ac8]/40 text-white text-[10px] font-bold rounded" onClick={() => setEditingDocId(null)}>Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={() => { setViewingDoc(doc); setViewTab('original'); }}
                        className="text-[10px] font-bold text-black/60 hover:text-black p-1 border border-[#a2d6f9]/20 rounded"
                      >📄 Ver documento</button>
                      <button
                        onClick={() => { setViewingDoc(doc); setViewTab('ia'); }}
                        className="text-[10px] font-bold text-[#1e96fc]/60 hover:text-[#1e96fc] p-1 border border-[#1e96fc]/20 rounded"
                      >🧠 Ver Analisis Ia</button>
                      <button
                        onClick={() => {
                          setEditingDocId(doc.id)
                          if (doc.filename === '__bridge__') {
                            setEditBridgeTitle(doc.sections?.[0]?.ideas?.[0]?.main_idea || '')
                            setEditBridgeContent(doc.sections?.[0]?.content || '')
                          } else {
                            setEditFilename(doc.filename)
                          }
                        }}
                        className="text-[10px] font-bold text-black/40 hover:text-black"
                      >✏️</button>

                      <button
                        onClick={() => onDelete(doc.id)}
                        className="text-[10px] font-bold text-[#ffc600]/40 hover:text-[#ffc600] ml-auto p-1"
                      >🗑️</button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {/* Visualizador de Contenido Modal */}
      {viewingDoc && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[100] p-4" onClick={() => setViewingDoc(null)}>
          <div className="bg-[#eef5fb] w-full max-w-4xl max-h-[90vh] rounded-2xl shadow-2xl border-2 border-[#a2d6f9]/30 flex flex-col overflow-hidden animate-in zoom-in-95 duration-200" onClick={e => e.stopPropagation()}>
            <div className="p-6 border-b border-[#a2d6f9]/20 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-black">{viewingDoc.filename}</h2>
                <p className="text-xs text-black/40 uppercase tracking-tighter mt-1">Visor de Recursos de Conocimiento</p>
              </div>
              <button onClick={() => setViewingDoc(null)} className="text-black hover:text-black text-3xl">&times;</button>
            </div>

            <div className="flex bg-[#eef5fb] p-1 m-4 rounded-lg border border-[#a2d6f9]/20 w-fit">
              <button
                onClick={() => setViewTab('original')}
                className={`px-4 py-2 text-xs font-bold rounded ${viewTab === 'original' ? 'bg-[#072ac8] text-black' : 'text-black/60 hover:text-black'}`}
              >📄 Texto Extraído</button>
              <button
                onClick={() => setViewTab('ia')}
                className={`px-4 py-2 text-xs font-bold rounded ${viewTab === 'ia' ? 'bg-[#1e96fc] text-[#ffffff]' : 'text-[#1e96fc]/60 hover:text-[#1e96fc]'}`}
              >🧠 Análisis IA</button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 custom-scrollbar bg-[#eef5fb]">
              {viewTab === 'original' ? (
                <div className="whitespace-pre-wrap text-sm text-black leading-relaxed font-serif">
                  {viewingDoc.content_text || viewingDoc.sections?.[0]?.content || "No hay texto fuente disponible para este recurso."}
                </div>
              ) : (
                <div className="space-y-6">
                  {viewingDoc.sections?.map((sec, sidx) => (
                    <div key={sidx} className="bg-[#eef5fb] p-5 rounded-xl border border-[#a2d6f9]/20">
                      <h3 className="text-[#fcf300] font-bold mb-3 border-b border-[#fcf300]/20 pb-2 flex items-center gap-2">
                        <span className="text-[10px] bg-[#fcf300]/20 px-2 py-0.5 rounded">SEC {sidx + 1}</span>
                        {sec.heading}
                      </h3>
                      <p className="text-sm text-black/80 leading-relaxed mb-4">{sec.content}</p>
                      {sec.ideas?.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {sec.ideas.map((idea, iidx) => (
                            <div key={iidx} className="bg-[#eef5fb] px-3 py-2 rounded-lg border border-[#a2d6f9]/30">
                              <p className="text-xs font-bold text-black">{idea.main_idea}</p>
                              {idea.tags?.length > 0 && (
                                <div className="flex gap-1 mt-1">
                                  {idea.tags.map(t => <span key={t} className="text-[8px] text-[#1e96fc] opacity-60 uppercase">{t}</span>)}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 bg-[#eef5fb] border-t border-[#a2d6f9]/20 flex justify-end">
              <button onClick={() => setViewingDoc(null)} className="px-6 py-2 bg-[#072ac8] text-white font-bold rounded-lg text-sm">Cerrar Visor</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}



export default GraphView;
