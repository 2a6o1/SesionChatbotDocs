# Proyecto Session YY - Contexto de Sesión

**Fecha de inicio:** 2026-04-04
**Última actualización:** 2026-04-05
**Estado:** En desarrollo activo

## Descripción
Sistema web para análisis, compilación, organización y visualización (texto y gráfico) de ideas, funcionando como una wiki con relaciones entre conceptos.

## Objetivos principales
- Analizar automáticamente archivos .txt y PDF
- Detectar nuevos archivos o cambios existentes (file watcher)
- Extraer y marcar topicos en secciones aparte
- Categorizar el contenido
- Establecer relaciones entre ideas
- Visualizar conexiones (graph, mapa conceptual)
- Interfaz web completa (responsive)

## Stack tecnológico
- **Frontend:** React + Tailwind CSS (responsive, mobile-first)
- **Backend:** Python (FastAPI) - desarrollo local
- **Producción:** Railway.app (deployment)
- **Análisis de texto:** OpenRouter API (modelo actual: qwen/qwen3.6-plus:free)
- **Procesamiento PDF:** PyMuPDF (fitz)
- **Base de datos:** SQLite + tabla relations (desarrollo local)
  - Railway: PostgreSQL Railway managed DB
- **Embeddings (relaciones automáticas):** sentence-transformers (all-MiniLM-L6-v2) o fallback hash
- **Visualización:** react-force-graph-2d (grafos interactivos con layout de fuerza)
- **File watcher:** watchdog (Python) - desarrollo local

## Arquitectura
- **Monorepo:** backend/ (FastAPI) + frontend/ (Vite + React)
- **DB:** SQLite local con path absoluto
- **CORS:** Configurado para localhost:5173 → localhost:8000
- **Pipeline:** Upload → Extraer texto → LLM OpenRouter → Ideas/Tags/Heading → Embeddings → Save → Frontend

## Progreso
- [x] Iniciar sesión de planificación
- [x] Definir nombre y descripción del proyecto
- [x] Establecer objetivos principales
- [x] Seleccionar stack tecnológico
- [x] Crear análisis inicial y arquitectura detallada
- [x] Guardar estado para continuación
- [x] Crear estructura de proyecto (monorepo)
- [x] Configurar entorno de desarrollo (Python + Node)
- [x] Implementar backend FastAPI (health, upload, documents endpoints)
- [x] Implementar frontend React + Tailwind (UI brutalista, responsive)
- [x] Conectar frontend con backend (CORS, endpoints funcionales)
- [x] Implementar análisis de texto con OpenRouter (LLM pipeline funcional)
- [x] Configurar API key de OpenRouter
- [x] Procesamiento de PDF (PyMuPDF instalado y funcional)
- [x] Generación de embeddings (fallback funcional, sentence-transformers pendiente)
- [ ] Implementar file watcher para detección automática de archivos
- [x] Implementar detección automática de relaciones entre documentos
- [x] Implementar visualización de grafos (react-force-graph-2d)
- [ ] Configurar despliegue en Railway
- [ ] Testing y validación

## Pendiente: Próximo paso
Implementar file watcher — detectar archivos nuevos en carpeta y procesar automáticamente.

---
*Este archivo se actualiza automáticamente según avance la planificación.*