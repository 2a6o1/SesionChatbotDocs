import sys
import os
import io
import json
import base64
import uuid
import threading
from pathlib import Path
import logging, time

# MUST load env BEFORE importing anything that depends on it
BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv()

# Now these imports will use the correct DATABASE_URL
from app.db.init_db import engine, SessionLocal
from app.models import Base, Document, Section, Idea, Relation, SavedInsight

from fastapi import FastAPI, UploadFile, File, HTTPException, Form, Body, Request
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from sqlalchemy.orm import Session

from app.services.process_document import EmbeddingGenerator, RelationDetector, analyze_with_llm, generate_insight_from_nodes, analyze_image_with_llm, generate_synthesis_pdf, generate_presentation_pptx
from app.services.processor import DocumentProcessor
from app.services.search import SearchRegistry


@asynccontextmanager
async def lifespan(app: FastAPI):
    print("Iniciando Backend Session YY...")
    print(f"DB path: {engine.url}")
    # Ensure tables exist on startup
    Base.metadata.create_all(bind=engine)
    print("Database tables ensured.")
    yield
    print("Cerrando Backend Session YY...")
    engine.dispose()

app = FastAPI(
    title="Session YY API",
    description="Analyze, organize and visualize ideas from documents",
    version="0.1.0",
    lifespan=lifespan
)

# Configure basic logging for the backend console output
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
)
logger = logging.getLogger("uvicorn.error")

# Middleware to log every incoming request and its response status/time
@app.middleware("http")
async def log_requests(request: Request, call_next):
    start_time = time.time()
    logger.info(f"Incoming {request.method} {request.url.path}")
    response = await call_next(request)
    duration_ms = (time.time() - start_time) * 1000
    logger.info(f"{request.method} {request.url.path} -> {response.status_code} ({duration_ms:.2f}ms)")
    return response

UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

# --- CORS ---
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.post("/bridge")
async def create_bridge_node(
    text: str = Form(default=""),
    idea_ids: str = Form(default=""),
    title: str = Form(default=None),
    file: UploadFile = File(None),
):
    """
    Create an intermediate (bridge) node connecting existing ideas.
    The bridge is an Idea-level entry. Accepts text input OR file upload.
    idea_ids: comma-separated list of idea IDs to connect to
    title: optional custom title for the bridge node
    """
    idea_id_strs = [x.strip() for x in idea_ids.split(",") if x.strip()] if idea_ids else []
    if not idea_id_strs:
        raise HTTPException(status_code=400, detail="Se requieren idea_ids para crear el puente")

    # Extract text: from file or text field
    extracted_text = text
    if file:
        ext = (file.filename or "").rsplit(".")[-1].lower() if "." in (file.filename or "") else ""
        content_bytes = await file.read()
        if ext == "txt":
            extracted_text = content_bytes.decode("utf-8")
        elif ext == "pdf":
            import fitz
            pdf_doc = fitz.open(stream=content_bytes, filetype="pdf")
            for page in pdf_doc:
                extracted_text += page.get_text()
            pdf_doc.close()
        else:
            raise HTTPException(status_code=400, detail="Solo .txt o .pdf")

    if not extracted_text or not extracted_text.strip():
        raise HTTPException(status_code=400, detail="El texto está vacío")

    # Generate embedding for the bridge text
    try:
        embedder = EmbeddingGenerator()
        embedding = embedder.generate(extracted_text)
    except Exception as e:
        print(f"[bridge] Embedding failed: {e}")
        embedding = None

    # LLM analysis if available
    api_key = os.getenv("OPENROUTER_API_KEY", "your_openrouter_api_key_here")
    llm_model = os.getenv("LLM_MODEL", "openrouter/owl-alpha")
    tags = ["intermedio"]
    summary = extracted_text[:300]
    heading = "Nodo intermedio"



    

    if api_key and api_key != "your_openrouter_api_key_here":
        try:
            analysis = analyze_with_llm(extracted_text[:3000], api_key, llm_model)
            tags = analysis.get("tags", ["intermedio"])
            if "tags" not in analysis or "intermedio" not in tags:
                tags.append("intermedio")
            # Clean tags
            tags = [t.replace('`},', '').replace('`}', '').strip() for t in tags if t]
            summary = analysis.get("summary", extracted_text[:300])
            heading = analysis.get("heading", "Nodo intermedio")
            # Clean up any LLM artifacts like `}, or `} from the output
            if heading:
                heading = heading.replace('`}', '').replace('`},', '').strip()
            if summary:
                summary = summary.replace('`}', '').replace('`},', '').strip()
        except Exception as e:
            print(f"[bridge] LLM analysis failed: {e}")

    # Override heading and summary if a custom title was provided
    if title:
        summary = title
        heading = title

    db = SessionLocal()
    try:
        # Create a special "bridge_doc" document to hold the section + idea
        bridge_doc = Document(
            filename="__bridge__",
            content_text=extracted_text,
            status="done",
        )
        db.add(bridge_doc)
        db.flush()

        bridge_section = Section(
            document_id=bridge_doc.id,
            heading="Intermedio: " + heading,
            content=extracted_text[:500],
            embedding=embedding,
        )
        db.add(bridge_section)
        db.flush()

        bridge_idea = Idea(
            section_id=bridge_section.id,
            main_idea=summary,
            tags=tags,
            embedding=embedding,
            confidence=100,
        )
        db.add(bridge_idea)
        db.flush()

        # Helper to extract integer ID from node ID string (e.g., "idea_5", "bridge_12", "5")
        def _extract_int_id(s):
            if s.isdigit():
                return int(s)
            if '_' in s:
                try:
                    return int(s.rsplit('_', 1)[-1])
                except ValueError:
                    return None
            return None

        # Create relations: bridge_idea <-> each selected idea
        for idea_str in idea_id_strs:
            target_id = _extract_int_id(idea_str)
            if target_id is None:
                continue
            db.add(Relation(
                source_idea_id=bridge_idea.id,
                target_idea_id=target_id,
                relation_type="bridge",
                confidence=100,
            ))

        # Collect valid target IDs for response
        connected_ids = [_extract_int_id(x) for x in idea_id_strs]
        connected_ids = [i for i in connected_ids if i is not None]

        db.commit()
        db.refresh(bridge_idea)

        return {
            "id": bridge_idea.id,
            "main_idea": bridge_idea.main_idea,
            "tags": bridge_idea.tags,
            "connected_to": connected_ids,
            "message": "Nodo intermedio creado exitosamente",
        }
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error creando nodo intermedio: {str(e)}")
    finally:
        db.close()

@app.get("/health")
async def health_check():
    return {"status": "ok"}


def build_excel_sections(df, doc_id):
    """Build sections from Excel DataFrame: one section per column + summary with concepts."""
    sections = []
    for col in df.columns:
        # Create section for this column
        section_content = f"Columna: {col}\n"
        section_content += f"Tipo de dato: {df[col].dtype}\n"
        section_content += f"Valores únicos: {df[col].dropna().nunique()}\n\n"
        section_content += "Valores:\n"

        # Add sample values (all if < 20, otherwise first 20)
        values = df[col].dropna().tolist()
        display_values = values[:20] if len(values) <= 20 else values[:20] + [f"... y {len(values) - 20} más"]
        for i, val in enumerate(display_values, 1):
            section_content += f"  {i}. {val}\n"

        # Add relation text for each value
        if len(values) > 0:
            section_content += f"\nRelaciones potenciales: Cada valor de '{col}' puede relacionarse con otros datos en {df.shape[1]} columnas."

        section = Section(
            document_id=doc_id,
            heading=f"Columna: {col}",
            content=section_content,
        )
        sections.append(section)

    # Add summary section with cross-column insights
    summary_content = f"Resumen del archivo Excel\n"
    summary_content += f"Formato: {df.shape[0]} filas x {df.shape[1]} columnas\n\n"
    summary_content += "Temas principales:\n"
    for i, col in enumerate(df.columns, 1):
        unique_count = df[col].dropna().nunique()
        summary_content += f"  {i}. {col}: {unique_count} valores únicos\n"

    summary_content += "\nDatos completos por fila:\n"
    for idx, row in df.head(30).iterrows():
        row_parts = []
        for col_name in df.columns:
            val = str(row[col_name])[:80] if str(row[col_name]).strip() else "N/A"
            row_parts.append(f"{col_name}: {val}")
        summary_content += f"Fila {idx+1}: {' | '.join(row_parts)}\n"

    summary_section = Section(
        document_id=doc_id,
        heading="Conceptos principales del Excel",
        content=summary_content,
    )
    sections.append(summary_section)

    return sections


@app.get("/graph")
async def get_graph():
    """Return hierarchical graph: Document -> Section -> Idea, with cross-idea relations."""
    db = SessionLocal()
    try:
        docs = db.query(Document).order_by(Document.filename).all()
        nodes = []
        edges = []
        node_counter = 1000
        # Map from DB idea.id to graph node ID (e.g., "idea_5" or "bridge_12")
        idea_id_to_node_id = {}

        for doc in docs:
            if not doc.sections:
                continue

            # Bridge documents: skip normal hierarchy, just show the idea as "intermedio"
            if doc.filename == "__bridge__":
                for section in doc.sections:
                    # Clean section heading and content
                    clean_heading = section.heading.replace('`}', '').replace('`},', '').strip() if section.heading else section.heading
                    clean_content = section.content.replace('`}', '').replace('`},', '').strip() if section.content else section.content
                    for idea in section.ideas:
                        # Use distinct prefix for bridge nodes to avoid collision
                        idea_node_id = f"bridge_{idea.id}"
                        tags = idea.tags or []
                        is_bridge = "intermedio" in tags
                        # Clean idea main_idea
                        clean_main_idea = idea.main_idea.replace('`}', '').replace('`},', '').strip() if idea.main_idea else ""
                        # Clean tags
                        clean_tags = [t.replace('`}', '').replace('`},', '').strip() for t in tags if t]
                        nodes.append({
                            "id": idea_node_id,
                            "level": "intermedio" if is_bridge else "idea",
                            "name": clean_main_idea[:120],
                            "label": clean_main_idea[:120],
                            "document": "Intermedio",
                            "tags": clean_tags + ["intermedio"],
                            "section": clean_heading,
                            "content": clean_content,
                            "db_id": doc.id,
                        })
                        idea_id_to_node_id[idea.id] = idea_node_id
                continue

            # Document node (level 1 - large) - clean filename
            clean_doc_filename = doc.filename.replace('`}', '').replace('`},', '').strip() if doc.filename else doc.filename
            doc_node_id = f"doc_{doc.id}"
            nodes.append({
                "id": doc_node_id,
                "level": "document",
                "name": clean_doc_filename,
                "label": clean_doc_filename,
                "document": clean_doc_filename,
                "tags": [],
                "status": doc.status,
                "db_id": doc.id,
            })

            for section in doc.sections:
                # Clean section heading and content
                clean_heading = section.heading.replace('`}', '').replace('`},', '').strip() if section.heading else section.heading
                clean_content = section.content.replace('`}', '').replace('`},', '').strip() if section.content else section.content
                # Section node (level 2 - medium)
                sec_node_id = f"sec_{section.id}"
                nodes.append({
                    "id": sec_node_id,
                    "level": "section",
                    "name": clean_heading,
                    "label": clean_heading,
                    "document": clean_doc_filename,
                    "tags": [],
                    "content": clean_content,
                    "section_id": section.id,
                })
                # Edge: document -> section
                edges.append({
                    "source": doc_node_id,
                    "target": sec_node_id,
                    "type": "hierarchy",
                    "confidence": 100,
                })

                for idea in section.ideas:
                    # Idea node (level 3 - small)
                    idea_node_id = f"idea_{idea.id}"
                    # Clean idea main_idea and tags
                    clean_main_idea = idea.main_idea.replace('`}', '').replace('`},', '').strip() if idea.main_idea else ""
                    clean_tags = [t.replace('`}', '').replace('`},', '').strip() for t in (idea.tags or []) if t]
                    nodes.append({
                        "id": idea_node_id,
                        "level": "idea",
                        "name": clean_main_idea[:120],
                        "label": clean_main_idea[:120],
                        "document": clean_doc_filename,
                        "tags": clean_tags,
                        "section": clean_heading,
                    })
                    # Map this idea's DB ID to its node ID
                    idea_id_to_node_id[idea.id] = idea_node_id
                    # Edge: section -> idea
                    edges.append({
                        "source": sec_node_id,
                        "target": idea_node_id,
                        "type": "hierarchy",
                        "confidence": 100,
                    })

        # Cross-idea semantic similarity relations
        relations = db.query(Relation).all()
        for rel in relations:
            # Look up the graph node IDs using the mapping
            src_id = idea_id_to_node_id.get(rel.source_idea_id)
            tgt_id = idea_id_to_node_id.get(rel.target_idea_id)
            # Only add if both idea nodes exist in the graph
            if src_id and tgt_id:
                edges.append({
                    "source": src_id,
                    "target": tgt_id,
                    "type": rel.relation_type or "similar",
                    "confidence": rel.confidence,
                })

        return {"nodes": nodes, "edges": edges}
    finally:
        db.close()

@app.delete("/documents/{doc_id}")
async def delete_document(doc_id: int):
    """Delete a document and all its sections/ideas/relations"""
    db = SessionLocal()
    try:
        doc = db.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            raise HTTPException(status_code=404, detail="Documento no encontrado")

        # Delete related data (cascade will handle sections/ideas/relations due to cascade="all, delete-orphan")
        db.delete(doc)
        db.commit()
        return {"message": "Documento eliminado exitosamente"}
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error eliminando documento: {str(e)}")
    finally:
        db.close()

@app.patch("/documents/{doc_id}")
async def update_document(
    doc_id: int,
    filename: str = Body(None, embed=True),
    hidden: bool = Body(None, embed=True),
    title: str = Body(None, embed=True),
    content: str = Body(None, embed=True)
):
    """Update document filename, hide/unhide, or edit bridge node title/content"""
    db = SessionLocal()
    try:
        doc = db.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            raise HTTPException(status_code=404, detail="Documento no encontrado")

        if filename is not None:
            doc.filename = filename

        if hidden is not None:
            # Store hidden state in doc_metadata
            metadata = doc.doc_metadata or {}
            metadata['hidden'] = hidden
            doc.doc_metadata = metadata

        # If bridge document, allow updating its title (idea.main_idea) and content (section.content)
        if doc.filename == "__bridge__":
            # Get the first section (bridge has one section)
            section = db.query(Section).filter(Section.document_id == doc.id).first()
            if section:
                if content is not None:
                    section.content = content
                if title is not None:
                    # Get first idea in the section
                    idea = db.query(Idea).filter(Idea.section_id == section.id).first()
                    if idea:
                        idea.main_idea = title

        db.commit()
        db.refresh(doc)
        return {
            "id": doc.id,
            "filename": doc.filename,
            "status": doc.status,
            "doc_metadata": doc.doc_metadata,
            "message": "Documento actualizado exitosamente"
        }
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error actualizando documento: {str(e)}")
    finally:
        db.close()


@app.get("/api/insights")
async def get_insights():
    """List all saved insights"""
    db = SessionLocal()
    try:
        insights = db.query(SavedInsight).order_by(SavedInsight.created_at.desc()).all()
        return [{
            "id": i.id,
            "title": i.title,
            "content": i.content,
            "prompt": i.prompt,
            "model_used": i.model_used,
            "context_nodes": i.context_nodes,
            "created_at": i.created_at.isoformat() if i.created_at else None
        } for i in insights]
    finally:
        db.close()


@app.post("/api/insights")
async def save_insight(req: dict = Body(...)):
    """Save a new IA insight"""
    db = SessionLocal()
    try:
        title = req.get("title", f"Análisis - {func.now()}")
        new_insight = SavedInsight(
            title=title,
            content=req.get("content", ""),
            prompt=req.get("prompt", ""),
            model_used=req.get("model_used", ""),
            context_nodes=req.get("context_nodes", [])
        )
        db.add(new_insight)
        db.commit()
        db.refresh(new_insight)
        return {"message": "Insight guardado", "id": new_insight.id}
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()

@app.delete("/api/insights/{insight_id}")
async def delete_insight(insight_id: int):
    """Delete an insight"""
    db = SessionLocal()
    try:
        insight = db.query(SavedInsight).filter(SavedInsight.id == insight_id).first()
        if not insight:
            raise HTTPException(status_code=404, detail="Insight no encontrado")
        db.delete(insight)
        db.commit()
        return {"message": "Insight eliminado"}
    finally:
        db.close()


@app.get("/documents")
async def get_documents():
    """Return all processed documents with their sections and ideas"""
    db = SessionLocal()
    try:
        docs = db.query(Document).order_by(Document.created_at.desc()).all()
        result = []
        for doc in docs:
            # Skip hidden non-bridge documents
            if doc.filename != "__bridge__":
                metadata = doc.doc_metadata or {}
                if metadata.get('hidden'):
                    continue

            doc_dict = {
                "id": doc.id,
                "filename": doc.filename,
                "content_text": doc.content_text,
                "status": doc.status,
                "created_at": doc.created_at.isoformat() if doc.created_at else None,
                "sections": [],
            }
            # Build sections and ideas
            for section in doc.sections:
                # Clean heading and content from LLM artifacts
                clean_heading = section.heading
                clean_content = section.content
                if clean_heading:
                    clean_heading = clean_heading.replace('`},', '').replace('`}', '').strip()
                if clean_content:
                    clean_content = clean_content.replace('`},', '').replace('`}', '').strip()
                section_dict = {
                    "id": section.id,
                    "heading": clean_heading,
                    "content": clean_content,
                    "embedding": section.embedding,
                    "ideas": [],
                }
                for idea in section.ideas:
                    clean_main_idea = idea.main_idea
                    clean_idea_tags = idea.tags or []
                    if clean_main_idea:
                        clean_main_idea = clean_main_idea.replace('`},', '').replace('`}', '').strip()
                    if clean_idea_tags:
                        clean_idea_tags = [t.replace('`},', '').replace('`}', '').strip() for t in clean_idea_tags if t]
                    idea_dict = {
                        "id": idea.id,
                        "main_idea": clean_main_idea,
                        "tags": clean_idea_tags,
                        "confidence": idea.confidence,
                    }
                    section_dict["ideas"].append(idea_dict)
                doc_dict["sections"].append(section_dict)

            # For bridge documents, include connected target ideas
            if doc.filename == "__bridge__":
                bridge_idea_id = None
                if doc_dict["sections"] and doc_dict["sections"][0]["ideas"]:
                    bridge_idea_id = doc_dict["sections"][0]["ideas"][0]["id"]
                if bridge_idea_id:
                    bridge_rels = db.query(Relation).filter(
                        Relation.source_idea_id == bridge_idea_id,
                        Relation.relation_type == "bridge"
                    ).all()
                    target_ids = [r.target_idea_id for r in bridge_rels]
                    target_ideas = db.query(Idea).filter(Idea.id.in_(target_ids)).all() if target_ids else []
                    doc_dict["connected_ideas"] = [
                        {"id": ti.id, "main_idea": ti.main_idea.replace('`},', '').replace('`}', '').strip() if ti.main_idea else ''}
                        for ti in target_ideas
                    ]
                else:
                    doc_dict["connected_ideas"] = []

            result.append(doc_dict)
        return {"documents": result, "total": len(result)}
    finally:
        db.close()


@app.get("/api/documents/{doc_id}/content")
async def get_document_content(doc_id: int):
    """Return full extracted text and metadata for a single document."""
    db = SessionLocal()
    try:
        doc = db.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            raise HTTPException(status_code=404, detail="Documento no encontrado")

        sections_data = []
        for sec in doc.sections:
            sections_data.append({
                "id": sec.id,
                "heading": sec.heading or "",
                "content": sec.content or "",
                "ideas": [{"id": i.id, "main_idea": i.main_idea} for i in sec.ideas]
            })

        return {
            "id": doc.id,
            "filename": doc.filename,
            "content_text": doc.content_text or "",
            "status": doc.status,
            "created_at": doc.created_at.isoformat() if doc.created_at else None,
            "sections": sections_data,
        }
    finally:
        db.close()


@app.get("/api/documents/{doc_id}/file")
async def serve_document_file(doc_id: int):
    """Serve the original uploaded file for viewing in browser."""
    from fastapi.responses import FileResponse
    db = SessionLocal()
    try:
        doc = db.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            raise HTTPException(status_code=404, detail="Documento no encontrado")

        # Try uploads directory with the stored filename
        metadata = doc.doc_metadata or {}
        stored_name = metadata.get("stored_filename", doc.filename)

        candidate_paths = [
            UPLOAD_DIR / stored_name,
            UPLOAD_DIR / doc.filename,
        ]

        for path in candidate_paths:
            if path.exists():
                media_type = "application/pdf" if str(path).endswith(".pdf") else \
                             "image/png" if str(path).lower().endswith(".png") else \
                             "image/jpeg" if str(path).lower().endswith((".jpg", ".jpeg")) else \
                             "text/plain"
                return FileResponse(
                    path=str(path),
                    media_type=media_type,
                    filename=doc.filename
                )

        raise HTTPException(status_code=404, detail="Archivo original no disponible")
    finally:
        db.close()


@app.post("/api/documents/{doc_id}/reprocess")
async def reprocess_document(doc_id: int, req: dict = Body(...)):
    """Re-run LLM analysis on a document with an optional custom prompt, updating sections and ideas."""
    db = SessionLocal()
    try:
        doc = db.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            raise HTTPException(status_code=404, detail="Documento no encontrado")

        text = doc.content_text or ""
        if not text.strip():
            # fallback: try concatenating existing sections
            text = " ".join(s.content or "" for s in doc.sections)
        if not text.strip():
            raise HTTPException(status_code=400, detail="El documento no tiene texto extraído para reprocesar.")

        api_key = os.getenv("OPENROUTER_API_KEY", "")
        model = req.get("llm_model") or os.getenv("LLM_MODEL", "google/gemini-2.5-flash")
        custom_prompt = req.get("prompt", "").strip()

        # Build analysis prompt (with optional user prompt override)
        from app.services.process_document import analyze_with_llm, EmbeddingGenerator
        import httpx, json as _json

        if custom_prompt:
            base_url = "https://openrouter.ai/api/v1/chat/completions"
            full_prompt = f"""El usuario ha pedido el siguiente procesamiento especial:
"{custom_prompt}"

Texto del documento:
---
{text[:4000]}
---

Responde SOLO con este formato JSON (sin texto extra):
{{
  "heading": "Un título conciso que refleje el análisis solicitado",
  "summary": "Resumen del contenido según las instrucciones del usuario",
  "key_ideas": ["idea 1", "idea 2", "idea 3"],
  "tags": ["tag1", "tag2", "tag3"]
}}
Todo en español."""

            payload = {
                "model": model,
                "messages": [
                    {"role": "system", "content": "Eres un analista experto. Sigue las instrucciones del usuario y devuelve JSON válido."},
                    {"role": "user", "content": full_prompt}
                ],
                "temperature": 0.4,
                "max_tokens": 1500,
            }
            headers = {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            }
            response = httpx.post(base_url, json=payload, headers=headers, timeout=120.0)
            response.raise_for_status()
            raw = response.json()["choices"][0]["message"]["content"].strip()
            # Clean markdown
            if raw.startswith("```json"): raw = raw[7:]
            elif raw.startswith("```"): raw = raw[3:]
            if raw.endswith("```"): raw = raw[:-3]
            try:
                analysis = _json.loads(raw.strip())
            except Exception:
                import re as _re
                m = _re.search(r'\{.*\}', raw, _re.DOTALL)
                analysis = _json.loads(m.group()) if m else {}
        else:
            analysis = analyze_with_llm(text, api_key, model)

        analysis.setdefault("heading", "Reprocesado")
        analysis.setdefault("summary", text[:200])
        analysis.setdefault("key_ideas", [])
        analysis.setdefault("tags", [])

        # Delete old sections/ideas (cascade) and insert fresh ones
        for sec in list(doc.sections):
            db.delete(sec)
        db.flush()

        embedder = EmbeddingGenerator()
        summary_text = analysis["summary"]

        new_section = Section(
            document_id=doc.id,
            heading=analysis["heading"],
            content=summary_text,
        )
        if embedder.available:
            new_section.embedding = embedder.generate(summary_text)
        db.add(new_section)
        db.flush()

        for idea_text in analysis.get("key_ideas", []):
            idea = Idea(
                section_id=new_section.id,
                main_idea=idea_text,
                tags=analysis.get("tags", []),
                confidence=85,
            )
            if embedder.available:
                idea.embedding = embedder.generate(idea_text)
            db.add(idea)

        db.commit()
        db.refresh(new_section)

        return {
            "message": "Documento reprocesado exitosamente",
            "doc_id": doc.id,
            "heading": analysis["heading"],
            "summary": summary_text,
            "ideas_count": len(analysis.get("key_ideas", [])),
            "ideas": analysis.get("key_ideas", []),
            "tags": analysis.get("tags", []),
        }
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()


# DocumentProcessor will handle Excel extraction now


@app.post("/upload")
async def upload_document(
    file: UploadFile = File(...),
    llm_model: str | None = Form(None)
):
    """Upload a .txt, .pdf, or .xlsx document for analysis"""
    filename = file.filename or "unknown"
    content_bytes = await file.read()
    
    db = SessionLocal()
    try:
        api_key = os.getenv("OPENROUTER_API_KEY", "")
        active_llm_model = llm_model if llm_model else os.getenv("LLM_MODEL", "google/gemini-2.5-flash")
        
        processor = DocumentProcessor(db, api_key, active_llm_model, UPLOAD_DIR)
        return {
            "id": new_doc.id,
            "filename": new_doc.filename,
            "status": new_doc.status,
            "message": f"Documento '{filename}' procesado exitosamente",
            "sections_count": len(new_doc.sections),
            "llm_used": bool(api_key and api_key != "your_openrouter_api_key_here"),
        }
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error procesando documento: {str(e)}")
    finally:
        db.close()

from pydantic import BaseModel

class InsightRequest(BaseModel):
    selected_node_ids: list[str]
    instructions: str
    llm_model: str = "google/gemini-2.5-flash"

LIBRARY_DIR = BASE_DIR.parent / "bibliorecurso"
LIBRARY_DIR.mkdir(exist_ok=True)

@app.get("/api/library/status")
async def get_library_status():
    """List files in bibliorecurso and their sync status"""
    db = SessionLocal()
    try:
        files = []
        for file_path in LIBRARY_DIR.glob("*"):
            if file_path.is_file():
                filename = file_path.name
                mtime = file_path.stat().st_mtime
                
                doc = db.query(Document).filter(Document.filename == filename).first()
                status = "new"
                if doc:
                    if doc.doc_metadata and doc.doc_metadata.get("last_mtime") == mtime:
                        status = "synced"
                    else:
                        status = "outdated"
                
                files.append({
                    "filename": filename,
                    "status": status,
                    "mtime": mtime
                })
        return files
    finally:
        db.close()

@app.post("/api/library/sync")
async def sync_library():
    """Sync all files in bibliorecurso with the database"""
    db = SessionLocal()
    api_key = os.getenv("OPENROUTER_API_KEY", "")
    model = os.getenv("LLM_MODEL", "google/gemini-2.5-flash")
    processor = DocumentProcessor(db, api_key, model, UPLOAD_DIR)
    
    results = []
    try:
        for file_path in LIBRARY_DIR.glob("*"):
            if file_path.is_file():
                try:
                    doc = processor.process_file(file_path, is_library=True)
                    results.append({"filename": file_path.name, "status": "ok"})
                except Exception as e:
                    results.append({"filename": file_path.name, "status": "error", "message": str(e)})
        return results
    finally:
        db.close()

@app.post("/api/search")
async def search_query(req: dict = Body(...)):
    """Semantic search and RAG answering"""
    query = req.get("query")
    if not query:
        raise HTTPException(status_code=400, detail="Query is required")
    
    db = SessionLocal()
    try:
        api_key = os.getenv("OPENROUTER_API_KEY", "")
        model = os.getenv("LLM_MODEL", "google/gemini-2.5-flash")
        
        searcher = SearchRegistry(db, api_key, model)
        result = searcher.answer_query(query)
        return result
    finally:
        db.close()

@app.post("/api/generate-insight")
async def generate_insight_endpoint(req: InsightRequest):
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key or api_key == "your_openrouter_api_key_here":
        raise HTTPException(status_code=400, detail="OPENROUTER_API_KEY no configurado")

    db = SessionLocal()
    try:
        context_parts = []
        for node_id in req.selected_node_ids:
            if node_id.startswith("doc_"):
                doc_id = int(node_id[4:])
                doc = db.query(Document).filter(Document.id == doc_id).first()
                if doc:
                    # Incluir resumen/texto fuente del documento
                    context_parts.append(f"### DOCUMENTO: {doc.filename}\n{doc.content_text or ''}")
                    
                    # Incluir todas las secciones del documento para contexto completo
                    sections = db.query(Section).filter(Section.document_id == doc.id).all()
                    for sec in sections:
                        context_parts.append(f"#### Sección: {sec.heading}\n{sec.content or ''}")
                        
                        # Incluir ideas de esta sección
                        ideas = db.query(Idea).filter(Idea.section_id == sec.id).all()
                        for idea in ideas:
                            context_parts.append(f"- Idea extraída: {idea.main_idea}")

            elif node_id.startswith("sec_"):
                sec_id = int(node_id[4:])
                sec = db.query(Section).filter(Section.id == sec_id).first()
                if sec:
                    context_parts.append(f"### SECCIÓN AISLADA: {sec.heading}\n{sec.content[:3000]}")
                    
                    # Obtener ideas de esta sección específica
                    ideas = db.query(Idea).filter(Idea.section_id == sec.id).all()
                    for idea in ideas:
                        context_parts.append(f"- Idea relacionada: {idea.main_idea}")

            elif node_id.startswith("bridge_") or node_id.startswith("idea_"):
                try:
                    idea_id = int(node_id.split("_")[1])
                    idea = db.query(Idea).filter(Idea.id == idea_id).first()
                    if idea: context_parts.append(f"### IDEA ESPECÍFICA: {idea.main_idea}")
                except:
                    pass

        full_context = "\n\n".join(context_parts)
        if not full_context.strip():
            full_context = "No se ha seleccionado contenido específico."

        result = generate_insight_from_nodes(
            context=full_context,
            instruction=req.instructions,
            api_key=api_key,
            model=req.llm_model,
            images=None # Desactivado por petición del usuario para usar solo texto extraído
        )
        
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()


class SaveInsightRequest(BaseModel):
    title: str
    report: str
    ideas: list[dict]
    selected_node_ids: list[str] = []

@app.post("/api/save-insight")
async def save_insight_endpoint(req: SaveInsightRequest):
    db = SessionLocal()
    try:
        new_doc = Document(
            filename=f"🤖 Insight: {req.title}",
            content_text=req.report,
            status="done"
        )
        db.add(new_doc)
        db.commit()
        db.refresh(new_doc)

        # Main section with the report
        main_sec = Section(
            document_id=new_doc.id,
            heading="Reporte Analítico",
            content=req.report
        )
        db.add(main_sec)
        db.commit()
        db.refresh(main_sec)

        from app.services.process_document import EmbeddingGenerator, RelationDetector
        embedder = EmbeddingGenerator()
        detector = RelationDetector()

        # Add the ideas and generate embeddings
        for idata in req.ideas:
             new_idea = Idea(
                 section_id=main_sec.id,
                 main_idea=idata.get("title", idata.get("content", "Idea Nueva")),
                 tags=idata.get("tags", ["insight"]),
                 confidence=90
             )
             if embedder.available:
                 new_idea.embedding = embedder.generate(f"{new_idea.main_idea} {idata.get('content', '')}")
             db.add(new_idea)
        
        db.commit()
        
        # Automatic linking (run detection)
        try:
            if embedder.available:
                new_ideas = db.query(Idea).filter(Idea.section_id == main_sec.id).all()
                all_ideas = db.query(Idea).filter(Idea.section_id != main_sec.id).all()
                existing_embeddings = [(i.id, i.embedding) for i in all_ideas if i.embedding]
                
                for idea in new_ideas:
                    if existing_embeddings:
                        relations = detector.find_relations(idea.embedding, existing_embeddings)
                        for rel in relations:
                            db.add(Relation(
                                source_idea_id=idea.id,
                                target_idea_id=rel["target_idea_id"],
                                relation_type="similar",
                                confidence=int(rel["confidence"] * 100),
                            ))
                db.commit()
        except Exception as e:
            print(f"[save-insight] linking error: {e}")

        return {"message": "Insight guardado como nuevo recurso", "doc_id": new_doc.id}
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()


@app.post("/analyze_image")
async def analyze_image_endpoint(
    file: UploadFile = File(...),
    instructions: str = Form(""),
    llm_model: str = Form("google/gemini-2.5-flash")
):
    db = SessionLocal()
    try:
        api_key = os.getenv("OPENROUTER_API_KEY", "")
        if not api_key or api_key == "your_openrouter_api_key_here":
            raise HTTPException(status_code=400, detail="OPENROUTER_API_KEY no configurado")

        content_bytes = await file.read()
        processor = DocumentProcessor(db, api_key, llm_model, UPLOAD_DIR)
        new_doc = processor.process_upload(content_bytes, file.filename)

        return {
            "id": new_doc.id,
            "filename": new_doc.filename,
            "status": new_doc.status,
            "message": "Imagen procesada exitosamente"
        }
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()


from pydantic import BaseModel
from typing import List

class SynthesisRequest(BaseModel):
    selected_node_ids: List[str]
    instructions: str
    insight_result: str
    llm_model: str = "google/gemini-2.5-flash"

@app.post("/api/generate-synthesis")
def api_generate_synthesis(req: SynthesisRequest):
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENROUTER_API_KEY no configurado")

    db = SessionLocal()
    try:
        context_parts = []
        for id_str in req.selected_node_ids:
            if id_str.startswith("doc_"):
                continue
            try:
                numeric_id = int(id_str)
                idea = db.query(Idea).filter(Idea.id == numeric_id).first()
                if idea:
                    context_parts.append(f"[Idea]: {idea.main_idea}")
                    continue
                sec = db.query(Section).filter(Section.id == numeric_id).first()
                if sec:
                    context_parts.append(f"[Sección]: {sec.heading}\n{sec.content}")
                    continue
            except ValueError:
                pass

        context_text = "\n\n".join(context_parts)
        
        md_content = generate_synthesis_pdf(
            context=context_text,
            instruction=req.instructions,
            insight_result=req.insight_result,
            api_key=api_key,
            model=req.llm_model
        )
        return {"report": md_content}
    finally:
        db.close()


@app.post("/api/generate-presentation")
def api_generate_presentation(req: SynthesisRequest):
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENROUTER_API_KEY no configurado")

    db = SessionLocal()
    try:
        context_parts = []
        for id_str in req.selected_node_ids:
            if id_str.startswith("doc_"):
                continue
            try:
                numeric_id = int(id_str)
                idea = db.query(Idea).filter(Idea.id == numeric_id).first()
                if idea:
                    context_parts.append(f"[Idea]: {idea.main_idea}")
                    continue
                sec = db.query(Section).filter(Section.id == numeric_id).first()
                if sec:
                    context_parts.append(f"[Sección]: {sec.heading}\n{sec.content}")
                    continue
            except ValueError:
                pass

        context_text = "\n\n".join(context_parts)
        
        pptx_data = generate_presentation_pptx(
            context=context_text,
            instruction=req.instructions,
            insight_result=req.insight_result,
            api_key=api_key,
            model=req.llm_model
        )
        return pptx_data
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
