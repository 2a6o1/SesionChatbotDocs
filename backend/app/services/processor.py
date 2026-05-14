import os
import io
import json
import base64
import uuid
import pandas as pd
from pathlib import Path
from typing import List, Dict, Optional
from sqlalchemy.orm import Session
import fitz  # PyMuPDF

from app.models import Document, Section, Idea, Relation
from app.services.process_document import (
    analyze_with_llm, 
    analyze_image_with_llm, 
    EmbeddingGenerator, 
    RelationDetector
)

class DocumentProcessor:
    def __init__(self, db: Session, api_key: str, model: str, upload_dir: Path):
        self.db = db
        self.api_key = api_key
        self.model = model
        self.upload_dir = upload_dir
        self.embedder = EmbeddingGenerator()
        self.detector = RelationDetector(threshold=0.75)

    def process_file(self, file_path: Path, is_library: bool = False) -> Document:
        """Process a file from the filesystem (used by Library Sync)"""
        filename = file_path.name
        with open(file_path, "rb") as f:
            content_bytes = f.read()
        
        # Determine last mtime for sync tracking
        mtime = file_path.stat().st_mtime
        
        # Check if already exists in DB
        doc = self.db.query(Document).filter(Document.filename == filename).first()
        if doc:
            # If it's a library file and mtime hasn't changed, skip or return
            if is_library and doc.doc_metadata and doc.doc_metadata.get("last_mtime") == mtime:
                return doc
            
            # If it changed, we should probably clear old data
            self._clear_document_data(doc)
        else:
            doc = Document(filename=filename, status="processing")
            self.db.add(doc)
            self.db.commit()
            self.db.refresh(doc)

        # Update metadata
        metadata = doc.doc_metadata or {}
        metadata.update({
            "is_library": is_library,
            "last_mtime": mtime,
        })
        doc.doc_metadata = metadata
        self.db.commit()

        return self._run_analysis(doc, content_bytes)

    def process_upload(self, content_bytes: bytes, filename: str) -> Document:
        """Process a file uploaded via API"""
        # Save internally for persistence
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "bin"
        storage_filename = f"{uuid.uuid4()}.{ext}"
        storage_path = self.upload_dir / storage_filename
        with open(storage_path, "wb") as f:
            f.write(content_bytes)

        doc = Document(
            filename=filename, 
            status="processing",
            doc_metadata={"original_file": storage_filename}
        )
        self.db.add(doc)
        self.db.commit()
        self.db.refresh(doc)

        return self._run_analysis(doc, content_bytes)

    def _run_analysis(self, doc: Document, content_bytes: bytes) -> Document:
        ext = doc.filename.rsplit(".", 1)[-1].lower() if "." in doc.filename else ""
        
        try:
            if ext in ("jpg", "jpeg", "png", "webp"):
                return self._process_as_image(doc, content_bytes, ext)
            else:
                return self._process_as_text_or_excel(doc, content_bytes, ext)
        except Exception as e:
            doc.status = "error"
            doc.doc_metadata = {**(doc.doc_metadata or {}), "error": str(e)}
            self.db.commit()
            raise e

    def _process_as_image(self, doc: Document, content_bytes: bytes, ext: str) -> Document:
        b64_data = base64.b64encode(content_bytes).decode('utf-8')
        mime_type = f"image/{'jpeg' if ext == 'jpg' else ext}"
        
        analysis = analyze_image_with_llm(
            base64_data=b64_data,
            mime_type=mime_type,
            instructions="Analiza este documento visual para el grafo de conocimiento.",
            api_key=self.api_key,
            model=self.model
        )

        doc.content_text = analysis.get("summary", "Sin transcripción.")
        
        # Create section
        section = Section(
            document_id=doc.id,
            heading=analysis.get("heading", "Análisis Visual"),
            content=analysis.get("summary", "Sin transcripción.")
        )
        self.db.add(section)
        self.db.commit()
        self.db.refresh(section)

        # Create ideas
        tags = analysis.get("tags", ["imagen"])
        for idea_text in analysis.get("key_ideas", []):
            if idea_text:
                db_idea = Idea(
                    section_id=section.id,
                    main_idea=idea_text,
                    tags=tags,
                    confidence=95
                )
                self.db.add(db_idea)
        
        self.db.commit()
        self._generate_embeddings_and_relations(doc)
        doc.status = "done"
        self.db.commit()
        return doc

    def _process_as_text_or_excel(self, doc: Document, content_bytes: bytes, ext: str) -> Document:
        # 1. Extract raw text
        text = ""
        is_excel = ext in ("xlsx", "xls", "xlsm", "csv")

        if ext == "txt":
            text = content_bytes.decode("utf-8", errors="replace")
        elif ext == "pdf":
            doc_pdf = fitz.open(stream=content_bytes, filetype="pdf")
            text_blocks = []
            for page in doc_pdf:
                text_blocks.append(page.get_text())
            doc_pdf.close()
            text = "\n\n".join(text_blocks)
        elif is_excel:
            text = self._extract_text_from_excel(content_bytes, doc.filename)

        doc.content_text = text
        self.db.commit()

        # 2. Sectioning
        if is_excel:
            self._process_excel_sections(doc, content_bytes)
        else:
            self._process_text_sections(doc, text)

        # 3. Finalize
        self._generate_embeddings_and_relations(doc)
        doc.status = "done"
        self.db.commit()
        return doc

    def _process_text_sections(self, doc: Document, text: str):
        # Group by approx 3000 chars
        paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
        if not paragraphs: paragraphs = [text.strip()]
        
        chunks = []
        current = ""
        for p in paragraphs:
            if len(current) + len(p) < 3000:
                current += p + "\n\n"
            else:
                if current: chunks.append(current.strip())
                current = p + "\n\n"
        if current: chunks.append(current.strip())

        for i, chunk in enumerate(chunks[:15]):
            analysis = analyze_with_llm(chunk, self.api_key, self.model)
            section = Section(
                document_id=doc.id,
                heading=analysis.get("heading", f"Parte {i+1}"),
                content=analysis.get("summary", chunk)
            )
            self.db.add(section)
            self.db.commit()
            self.db.refresh(section)

            tags = analysis.get("tags", ["documento"])
            for idea_text in analysis.get("key_ideas", []):
                self.db.add(Idea(
                    section_id=section.id,
                    main_idea=idea_text,
                    tags=tags,
                    confidence=90
                ))
            self.db.commit()

    def _process_excel_sections(self, doc: Document, content_bytes: bytes):
        # Simplified Excel processing for now (similar to main.py logic)
        import io
        ext = doc.filename.rsplit(".", 1)[-1].lower()
        if ext == "csv":
            df = pd.read_csv(io.BytesIO(content_bytes))
        else:
            df = pd.read_excel(io.BytesIO(content_bytes))
        
        limit = min(15, len(df.columns))
        for col in df.columns[:limit]:
            unique_vals = df[col].dropna().head(20).astype(str).tolist()
            col_content = f"Columna: {col}\nValores muestra: {', '.join(unique_vals)}"
            
            section = Section(
                document_id=doc.id,
                heading=f"Datos: {col}",
                content=col_content
            )
            self.db.add(section)
            self.db.commit()
            self.db.refresh(section)
            
            self.db.add(Idea(
                section_id=section.id,
                main_idea=f"Análisis de columna {col}: contiene {len(df[col].dropna())} valores.",
                tags=["excel", col],
                confidence=80
            ))
        self.db.commit()

    def _generate_embeddings_and_relations(self, doc: Document):
        # Embed sections and ideas
        for section in doc.sections:
            section.embedding = self.embedder.generate(section.content)
            for idea in section.ideas:
                idea.embedding = self.embedder.generate(idea.main_idea)
        self.db.commit()

        # Find relations
        all_ideas = self.db.query(Idea).filter(Idea.embedding.isnot(None)).all()
        new_ideas = [i for i in all_ideas if i.section and i.section.document_id == doc.id]
        
        for idea in new_ideas:
            existing = [(e.id, e.embedding) for e in all_ideas if e.id != idea.id]
            if not existing: continue
            
            relations = self.detector.find_relations(idea.embedding, existing)
            for rel in relations:
                # Check for existing relation to avoid duplicates
                exists = self.db.query(Relation).filter(
                    ((Relation.source_idea_id == idea.id) & (Relation.target_idea_id == rel["target_idea_id"])) |
                    ((Relation.source_idea_id == rel["target_idea_id"]) & (Relation.target_idea_id == idea.id))
                ).first()
                if not exists:
                    self.db.add(Relation(
                        source_idea_id=idea.id,
                        target_idea_id=rel["target_idea_id"],
                        relation_type="similar",
                        confidence=int(rel["confidence"] * 100)
                    ))
        self.db.commit()

    def _extract_text_from_excel(self, content_bytes: bytes, filename: str) -> str:
        import io
        ext = filename.rsplit(".", 1)[-1].lower()
        if ext == "csv":
            df = pd.read_csv(io.BytesIO(content_bytes))
        else:
            df = pd.read_excel(io.BytesIO(content_bytes))
        
        lines = [f"Archivo Excel: {filename}", f"Columnas: {', '.join(df.columns.tolist())}", f"Filas: {len(df)}", ""]
        for col in df.columns:
            samples = df[col].dropna().head(3).astype(str).tolist()
            lines.append(f"Columna '{col}': {len(df[col].dropna())} valores. Muestras: {', '.join(samples)}")
        return "\n".join(lines)

    def _clear_document_data(self, doc: Document):
        """Clear sections and ideas before reprocessing"""
        for sec in doc.sections:
            self.db.delete(sec)
        self.db.commit()
