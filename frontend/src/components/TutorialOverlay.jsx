import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'

// ─────────────────────────────────────────────────────────────────────────────
//  Tutorial steps definition
//  Each step: { id, selector, title, description, side, mode }
//  selector: CSS selector of the element to spotlight (or null for center)
//  side: 'top' | 'bottom' | 'left' | 'right' — where the tooltip appears
//  mode: 'biblioteca' | 'grafo' | null (null = doesn't change active mode)
// ─────────────────────────────────────────────────────────────────────────────
const STEPS = [
  {
    id: 'welcome',
    selector: null,
    title: '👋 Bienvenido a Populis Graffo',
    description:
      'Este tutorial interactivo te guiará por todas las funciones de la plataforma. Aprenderás a subir documentos, explorar el Grafo de Conocimiento y usar el análisis con IA.\n\n¡Naveguemos juntos!',
    side: 'center',
    mode: null,
  },
  {
    id: 'nav',
    selector: '[data-tutorial="nav"]',
    title: '🗂️ Navegación Principal',
    description:
      '**BIBLIOTECA** y **MI GRAFFO** son las dos grandes vistas de Populis.\n\n• **Biblioteca** — muestra todos tus documentos analizados en formato de tarjeta.\n• **Mi Graffo** — visualiza las conexiones entre ideas como un mapa neuronal interactivo.',
    side: 'bottom',
    mode: null,
  },
  {
    id: 'upload-section',
    selector: '[data-tutorial="upload-section"]',
    title: '📤 Carga de Datos',
    description:
      'Aquí puedes subir archivos para que la IA los analice automáticamente.\n\nFormatos compatibles: **.txt**, **.pdf**, **.xlsx / .xls**, **.csv** e **imágenes** (PNG, JPG, WEBP).\n\nEl sistema extrae las ideas principales y las conecta con tus documentos existentes.',
    side: 'right',
    mode: 'grafo',
  },
  {
    id: 'upload-tabs',
    selector: '[data-tutorial="upload-tabs"]',
    title: '📄 Documentos vs 🖼️ Visión IA',
    description:
      'Hay dos modos de carga:\n\n• **Documentos** — sube archivos de texto, PDF o Excel. La IA los lee y extrae conceptos clave.\n\n• **IA Imagen** — sube diagramas, infografías o mapas mentales. La IA *ve* la imagen y transcribe su estructura como nodos del grafo.',
    side: 'right',
    mode: 'grafo',
  },
  {
    id: 'file-input',
    selector: '[data-tutorial="file-input"]',
    title: '📁 Selector de Archivo',
    description:
      'Pulsa aquí para elegir un archivo desde tu ordenador. Una vez seleccionado, aparecerá su nombre y tamaño.\n\nLuego haz clic en **"Subir y Analizar"** para iniciar el procesamiento con IA.',
    side: 'right',
    mode: 'grafo',
  },
  {
    id: 'model-selector',
    selector: '[data-tutorial="model-selector"]',
    title: '⚙️ Selector de Modelo IA',
    description:
      'Aquí puedes elegir qué motor de IA se usará para analizar tus documentos.\n\nModelos disponibles: **Gemini 2.5 Flash** (recomendado, rápido), **Claude 3.5 Sonnet**, **GPT-4o Mini**, **Llama 3.1** (gratis), entre otros.\n\nPuedes poner un ID de modelo personalizado de OpenRouter.',
    side: 'left',
    mode: 'grafo',
  },
  {
    id: 'my-analyses',
    selector: '[data-tutorial="my-analyses"]',
    title: '📚 Mis Análisis',
    description:
      'Aquí se guardan todos los **Insights generados por IA** que hayas creado sobre tu base de conocimiento.\n\nHaz clic en cualquier análisis para leerlo en su panel completo. También puedes eliminarlos con el botón ×.',
    side: 'right',
    mode: 'grafo',
  },
  {
    id: 'grafo-tab',
    selector: '[data-tutorial="grafo-tab"]',
    title: '🗺️ Vista del Grafo',
    description:
      'El corazón de Populis. Aquí verás todas tus ideas como **nodos conectados** con físicas de fuerza.\n\n• Los nodos grandes (🟡) son **Documentos**.\n• Los medianos (🔵) son **Secciones**.\n• Los pequeños (💛) son **Ideas** atómicas.\n• Los celestes (🩵) son **Puentes** — nodos intermedios que tú creas manualmente.',
    side: 'bottom',
    mode: 'grafo',
  },
  {
    id: 'ia-insight-tab',
    selector: '[data-tutorial="ia-insight-tab"]',
    title: '🤖 IA Insight',
    description:
      'La pestaña más poderosa. Selecciona varios nodos en el Grafo (Ctrl+Click) y luego ven aquí.\n\nPuedes escribir una instrucción como "Compara estas ideas" y la IA generará:\n• Un **reporte en Markdown**\n• Una **gráfica interactiva** (si hay datos numéricos)\n• **Nuevas ideas** sugeridas para tu base de conocimiento\n• Exportar a **PDF** o **Presentación PPTX**',
    side: 'bottom',
    mode: 'grafo',
  },
  {
    id: 'bridge',
    selector: '[data-tutorial="bridge-btn"]',
    title: '🔗 Nodos Puente',
    description:
      'Con esta función puedes crear un **Nodo Intermedio** que conecte manualmente dos o más ideas de documentos distintos.\n\nEs útil para relacionar conceptos que la IA no detectó automáticamente pero que tú reconoces como vinculados.\n\nPuedes darle un título propio y un texto descriptivo.',
    side: 'bottom',
    mode: 'grafo',
  },
  {
    id: 'biblioteca',
    selector: '[data-tutorial="nav"]',
    title: '🏛️ Biblioteca — Tu Base de Conocimiento',
    description:
      'En **Biblioteca** puedes ver todos tus documentos procesados en formato visual de tarjetas.\n\nDe cada documento podrás:\n• Ver sus **secciones** e **ideas clave** extraídas\n• Ir directamente al **Grafo** de ese documento\n• **Reprocesar** con otra instrucción de IA\n• Ver el documento original completo',
    side: 'bottom',
    mode: 'biblioteca',
  },
  {
    id: 'done',
    selector: null,
    title: '🎉 ¡Listo! Ya conoces Populis Graffo',
    description:
      'Ahora tienes todo lo que necesitas para:\n\n✅ Subir documentos e imágenes\n✅ Explorar el Grafo de Conocimiento\n✅ Generar análisis con IA\n✅ Crear Puentes entre ideas\n✅ Exportar reportes en PDF y PPTX\n\n¡Comienza subiendo tu primer documento!',
    side: 'center',
    mode: null,
  },
]

// ─── Renders formatted description with basic **bold** markdown ───────────────
function FormattedDescription({ text }) {
  return (
    <p className="text-sm leading-relaxed text-white/85 whitespace-pre-line">
      {text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? (
          <strong key={i} className="text-white font-semibold">
            {part.slice(2, -2)}
          </strong>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </p>
  )
}

// ─── Progress dots ────────────────────────────────────────────────────────────
function StepDots({ total, current }) {
  return (
    <div className="flex items-center gap-1.5 justify-center">
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className={`rounded-full transition-all duration-300 ${
            i === current
              ? 'w-5 h-2 bg-[#fcf300]'
              : i < current
              ? 'w-2 h-2 bg-white/50'
              : 'w-2 h-2 bg-white/20'
          }`}
        />
      ))}
    </div>
  )
}

// ─── Main TutorialOverlay component ──────────────────────────────────────────
export default function TutorialOverlay({ onModeChange }) {
  const [isOpen, setIsOpen] = useState(false)
  const [step, setStep] = useState(0)
  const [spotlight, setSpotlight] = useState(null) // { top, left, width, height }
  const [tooltipPos, setTooltipPos] = useState({ top: 0, left: 0 })
  const [animKey, setAnimKey] = useState(0) // forces re-animation on step change
  const overlayRef = useRef(null)
  const resizeObRef = useRef(null)

  const currentStep = STEPS[step]
  const isFirst = step === 0
  const isLast = step === STEPS.length - 1

  // ── Compute spotlight position for current step ──────────────────────────
  const computeSpotlight = useCallback(() => {
    if (!currentStep?.selector) {
      setSpotlight(null)
      setTooltipPos({ top: '50%', left: '50%' })
      return
    }

    const el = document.querySelector(currentStep.selector)
    if (!el) {
      setSpotlight(null)
      setTooltipPos({ top: '50%', left: '50%' })
      return
    }

    const rect = el.getBoundingClientRect()
    const padding = 10
    const sp = {
      top: rect.top - padding,
      left: rect.left - padding,
      width: rect.width + padding * 2,
      height: rect.height + padding * 2,
    }
    setSpotlight(sp)

    // Tooltip positioning
    const gap = 16
    const tooltipW = 320
    const tooltipH = 260
    const vw = window.innerWidth
    const vh = window.innerHeight

    let top, left

    switch (currentStep.side) {
      case 'bottom':
        top = Math.min(sp.top + sp.height + gap, vh - tooltipH - gap)
        left = Math.min(Math.max(sp.left + sp.width / 2 - tooltipW / 2, gap), vw - tooltipW - gap)
        break
      case 'top':
        top = Math.max(sp.top - tooltipH - gap, gap)
        left = Math.min(Math.max(sp.left + sp.width / 2 - tooltipW / 2, gap), vw - tooltipW - gap)
        break
      case 'right':
        top = Math.min(Math.max(sp.top + sp.height / 2 - tooltipH / 2, gap), vh - tooltipH - gap)
        left = Math.min(sp.left + sp.width + gap, vw - tooltipW - gap)
        break
      case 'left':
        top = Math.min(Math.max(sp.top + sp.height / 2 - tooltipH / 2, gap), vh - tooltipH - gap)
        left = Math.max(sp.left - tooltipW - gap, gap)
        break
      default:
        top = vh / 2 - tooltipH / 2
        left = vw / 2 - tooltipW / 2
    }

    setTooltipPos({ top, left })
  }, [currentStep])

  // ── Re-compute spotlight after short delay (allows mode switch to settle) ──
  useEffect(() => {
    if (!isOpen) return

    // Trigger mode change if step requires it
    if (currentStep?.mode && onModeChange) {
      onModeChange(currentStep.mode)
    }

    const timer = setTimeout(() => {
      computeSpotlight()
      setAnimKey(k => k + 1)
    }, 200)

    return () => clearTimeout(timer)
  }, [step, isOpen, computeSpotlight, currentStep, onModeChange])

  // ── Recompute on resize ──────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return
    const handleResize = () => computeSpotlight()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [isOpen, computeSpotlight])

  // ── Keyboard navigation ──────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return
    const handleKey = (e) => {
      if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if (!isLast) setStep(s => s + 1)
      } else if (e.key === 'ArrowLeft') {
        if (!isFirst) setStep(s => s - 1)
      } else if (e.key === 'Escape') {
        closeTutorial()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [isOpen, isFirst, isLast])

  const openTutorial = () => {
    setStep(0)
    setIsOpen(true)
  }

  const closeTutorial = () => {
    setIsOpen(false)
    setStep(0)
    setSpotlight(null)
  }

  const goNext = () => {
    if (isLast) { closeTutorial(); return }
    setStep(s => s + 1)
  }

  const goPrev = () => {
    if (!isFirst) setStep(s => s - 1)
  }

  // ─── SVG mask for spotlight ──────────────────────────────────────────────
  const renderMask = () => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const r = 12 // border-radius

    if (!spotlight) {
      // Full dim, no cutout
      return (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          style={{ zIndex: 0 }}
        >
          <rect x={0} y={0} width={vw} height={vh} fill="rgba(0,0,0,0.72)" />
        </svg>
      )
    }

    const { top, left, width, height } = spotlight
    // Using SVG clip-path to punch a rounded-rect hole in the dim overlay
    return (
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        style={{ zIndex: 0 }}
      >
        <defs>
          <mask id="tutorial-mask">
            <rect x={0} y={0} width={vw} height={vh} fill="white" />
            <rect
              x={left}
              y={top}
              width={width}
              height={height}
              rx={r}
              ry={r}
              fill="black"
            />
          </mask>
        </defs>
        <rect
          x={0} y={0} width={vw} height={vh}
          fill="rgba(0,0,0,0.72)"
          mask="url(#tutorial-mask)"
        />
        {/* Spotlight border glow */}
        <rect
          x={left} y={top} width={width} height={height}
          rx={r} ry={r}
          fill="none"
          stroke="rgba(252,243,0,0.7)"
          strokeWidth="2"
          style={{ filter: 'drop-shadow(0 0 8px rgba(252,243,0,0.5))' }}
        />
      </svg>
    )
  }

  return (
    <>
      {/* ── Trigger button — discrete, fixed bottom-right ── */}
      <button
        data-tutorial="tutorial-btn"
        onClick={openTutorial}
        className="
          fixed bottom-5 right-5 z-[200]
          flex items-center gap-2
          bg-white/90 backdrop-blur-md
          border border-[#a2d6f9]/60
          text-[#072ac8] font-bold text-xs
          px-3.5 py-2 rounded-full
          shadow-[0_2px_16px_rgba(7,42,200,0.15)]
          hover:bg-[#072ac8] hover:text-white hover:border-[#072ac8]
          hover:shadow-[0_0_20px_rgba(7,42,200,0.4)]
          transition-all duration-300
          group
        "
        title="Abrir Tutorial"
      >
        <span className="text-base group-hover:animate-bounce">🎓</span>
        <span className="tracking-wide">Tutorial</span>
      </button>

      {/* ── Overlay Portal ── */}
      {isOpen &&
        createPortal(
          <div
            ref={overlayRef}
            className="fixed inset-0 z-[300]"
            style={{ isolation: 'isolate' }}
          >
            {/* Dimmed backdrop with SVG punch-out */}
            <div className="absolute inset-0" onClick={closeTutorial}>
              {renderMask()}
            </div>

            {/* Tooltip card */}
            <div
              key={animKey}
              onClick={e => e.stopPropagation()}
              className="
                absolute z-10
                w-[320px]
                bg-gradient-to-br from-[#0d1b6e] to-[#091650]
                border border-[#1e96fc]/40
                rounded-2xl shadow-[0_8px_40px_rgba(0,0,0,0.6)]
                overflow-hidden
                tutorial-card-enter
              "
              style={{
                top: tooltipPos.top,
                left: tooltipPos.left,
              }}
            >
              {/* Top accent line */}
              <div className="h-[3px] w-full bg-gradient-to-r from-[#fcf300] via-[#1e96fc] to-[#072ac8]" />

              {/* Step counter */}
              <div className="flex items-center justify-between px-5 pt-4 pb-2">
                <span className="text-[10px] font-bold text-white/40 uppercase tracking-widest">
                  Paso {step + 1} de {STEPS.length}
                </span>
                <button
                  onClick={closeTutorial}
                  className="w-6 h-6 flex items-center justify-center text-white/40 hover:text-white hover:bg-white/10 rounded-full transition-colors text-xs font-bold"
                  title="Cerrar tutorial (Esc)"
                >
                  ✕
                </button>
              </div>

              {/* Progress dots */}
              <div className="px-5 pb-3">
                <StepDots total={STEPS.length} current={step} />
              </div>

              {/* Content */}
              <div className="px-5 pb-4">
                <h3 className="text-base font-extrabold text-white mb-3 leading-tight">
                  {currentStep.title}
                </h3>
                <FormattedDescription text={currentStep.description} />
              </div>

              {/* Action buttons */}
              <div className="flex items-center justify-between px-5 pb-5 pt-1 gap-3">
                <button
                  onClick={goPrev}
                  disabled={isFirst}
                  className="
                    flex-1 py-2 rounded-xl text-sm font-bold
                    border border-white/20 text-white/60
                    hover:border-white/40 hover:text-white
                    disabled:opacity-0 disabled:pointer-events-none
                    transition-all duration-200
                  "
                >
                  ← Anterior
                </button>

                <button
                  onClick={goNext}
                  className="
                    flex-1 py-2 rounded-xl text-sm font-bold
                    bg-gradient-to-r from-[#fcf300] to-[#ffd000]
                    text-[#0d1b6e]
                    hover:from-[#ffe000] hover:to-[#fcf300]
                    hover:shadow-[0_0_16px_rgba(252,243,0,0.5)]
                    transition-all duration-200
                    shadow-[0_2px_8px_rgba(252,243,0,0.3)]
                  "
                >
                  {isLast ? '¡Empezar! 🚀' : 'Siguiente →'}
                </button>
              </div>

              {/* Keyboard hint */}
              <div className="px-5 pb-3 text-center">
                <span className="text-[9px] text-white/25 tracking-wider">
                  ← → Flechas del teclado • Esc para salir
                </span>
              </div>
            </div>

            {/* Pulsing ring around spotlight target */}
            {spotlight && (
              <div
                className="absolute pointer-events-none tutorial-pulse-ring"
                style={{
                  top: spotlight.top - 4,
                  left: spotlight.left - 4,
                  width: spotlight.width + 8,
                  height: spotlight.height + 8,
                  borderRadius: 16,
                }}
              />
            )}
          </div>,
          document.body
        )}

      <style>{`
        @keyframes tutorial-card-in {
          from { opacity: 0; transform: scale(0.93) translateY(8px); }
          to   { opacity: 1; transform: scale(1) translateY(0); }
        }
        .tutorial-card-enter {
          animation: tutorial-card-in 0.25s cubic-bezier(0.34,1.56,0.64,1) both;
        }

        @keyframes tutorialPulse {
          0%   { box-shadow: 0 0 0 0px rgba(252,243,0,0.5); opacity: 1; }
          70%  { box-shadow: 0 0 0 14px rgba(252,243,0,0); opacity: 0.7; }
          100% { box-shadow: 0 0 0 0px rgba(252,243,0,0); opacity: 0; }
        }
        .tutorial-pulse-ring {
          border: 2px solid rgba(252,243,0,0.6);
          animation: tutorialPulse 1.6s ease-out infinite;
        }
      `}</style>
    </>
  )
}
