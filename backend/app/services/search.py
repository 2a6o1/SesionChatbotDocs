"""Search and RAG answering with hybrid retrieval (keyword + semantic fallback).

Architecture:
- Scoring ignores Spanish stopwords to prevent noise
- Computes score per-field (section summary, ideas, raw text) and takes max
- Context sent to LLM includes: section summary + ideas + raw doc text
- All matched documents get sent, not just top-N sections
"""

import numpy as np
import logging
import re
import requests
import unicodedata
from collections import Counter
from sqlalchemy.orm import Session
from app.models import Section, Document, Idea

# ── Spanish stopwords to exclude from scoring ──────────────────────────────
STOPWORDS = {
    "que", "pasa", "como", "cuando", "donde", "cual", "quien", "cuanto",
    "hay", "hay", "por", "para", "con", "sin", "del", "los", "las", "una",
    "unos", "unas", "ese", "esa", "esos", "esas", "este", "esta", "estos",
    "estas", "aquel", "aquella", "aquellos", "aquellas", "mas", "muy", "pero",
    "sus", "les", "nos", "ser", "fue", "son", "era", "han", "has", "haber",
    "tener", "tiene", "puede", "pueden", "debe", "deben", "son", "esta",
    "sobre", "entre", "hasta", "desde", "ante", "bajo", "tras", "mediante",
    "segun", "durante", "hacia", "contra", "dentro", "fuera", "cerca", "lejos",
    "antes", "despues", "arriba", "abajo", "siempre", "nunca", "tambien",
    "porque", "aunque", "sino", "todo", "toda", "todos", "todas", "cada",
    "mucho", "poco", "tanto", "cuanto", "otro", "otra", "otros", "otras",
    "mismo", "misma", "mismos", "mismas", "propio", "propia", "propios",
    "cualquier", "cualquiera", "algo", "alguien", "nada", "nadie", "ninguno",
    "ninguna", "ningunos", "ningunas",
}

class SearchRegistry:
    def __init__(self, db: Session, api_key: str, model: str):
        self.db = db
        self.api_key = api_key
        self.model = model
        self._semantic_available = self._init_embedder()

    def _init_embedder(self):
        """Initialize the semantic embedder safely.
        If the current NumPy version is incompatible with `sentence_transformers`
        (which requires < 1.25), we simply skip loading it and keep the embedder
        disabled. This avoids import errors and unnecessary warnings.
        """
        import numpy as np
        try:
            # Determine major/minor version numbers
            major, minor, *_ = map(int, np.__version__.split('.')[:2])
            # Require NumPy < 1.25 for sentence_transformers compatibility
            if major > 1 or (major == 1 and minor >= 25):
                raise ImportError("NumPy version too new for SentenceTransformer (requires <1.25)")
            from sentence_transformers import SentenceTransformer
            self._st_model = SentenceTransformer('all-MiniLM-L6-v2')
            # Use INFO only when the embedder actually loads; otherwise stay silent.
            logging.getLogger("uvicorn.error").info("Semantic embedder loaded successfully.")
            return True
        except Exception:
            # Silently disable semantic search when not possible.
            self._st_model = None
            return False

    # ── Text utilities ─────────────────────────────────────────────────────
    @staticmethod
    def _normalize(text: str) -> str:
        """Lowercase + strip diacritics (ñ→n, á→a, etc.)."""
        nfkd = unicodedata.normalize('NFKD', text.lower())
        return ''.join(c for c in nfkd if not unicodedata.combining(c))

    def _tokenize(self, text: str):
        """Normalize, split on word chars, filter stopwords and single chars."""
        tokens = re.findall(r'\w+', self._normalize(text))
        return [t for t in tokens if len(t) >= 3 and t not in STOPWORDS]

    def _score_text(self, query_tokens: list, text: str) -> float:
        """
        Score a single text blob against query tokens.
        Uses: substring presence bonus + TF.
        """
        if not text or not query_tokens:
            return 0.0
        norm = self._normalize(text)
        tok = self._tokenize(norm)
        counter = Counter(tok)
        total = max(len(tok), 1)
        score = 0.0
        for token in query_tokens:
            # exact token count
            tf = counter.get(token, 0) / total
            # substring bonus: catches stems/conjugations ("calificacion" in "calificaciones")
            sub_bonus = 0.2 if token in norm else 0.0
            score += tf + sub_bonus
        return score

    # ── Semantic search ────────────────────────────────────────────────────
    def _semantic_search(self, query: str, top_k: int = 5):
        if not self._semantic_available:
            return []
        query_vec = np.array(self._st_model.encode(query))
        sections = self.db.query(Section).filter(Section.embedding.isnot(None)).all()
        results = []
        for sec in sections:
            try:
                sec_vec = np.array(sec.embedding)
                norm_val = np.linalg.norm(query_vec) * np.linalg.norm(sec_vec)
                sim = float(np.dot(query_vec, sec_vec) / norm_val) if norm_val > 0 else 0.0
                results.append({"section": sec, "score": sim})
            except Exception:
                continue
        results.sort(key=lambda x: x["score"], reverse=True)
        return results[:top_k]

    # ── Document-level search ──────────────────────────────────────────────
    def _score_document(self, query_tokens: list, doc: Document) -> float:
        """
        Score a document against the query by taking the MAX score across:
        - raw extracted text (content_text)
        - each section's AI summary
        - each section's ideas
        This avoids dilution from large text blobs.
        """
        scores = []

        # Raw extracted text
        if doc.content_text:
            scores.append(self._score_text(query_tokens, doc.content_text))

        for sec in (doc.sections or []):
            # AI summary text
            if sec.content:
                scores.append(self._score_text(query_tokens, sec.content))
            # Section heading
            if sec.heading:
                scores.append(self._score_text(query_tokens, sec.heading) * 1.5)
            # Each idea individually (ideas are dense, so score them at higher weight)
            for idea in (sec.ideas or []):
                if idea.main_idea:
                    scores.append(self._score_text(query_tokens, idea.main_idea) * 1.2)

        return max(scores) if scores else 0.0

    def _find_matching_docs(self, query: str):
        """Return all documents sorted by relevance, with score."""
        query_tokens = self._tokenize(query)
        if not query_tokens:
            return []

        docs = self.db.query(Document).all()
        results = []
        for doc in docs:
            score = self._score_document(query_tokens, doc)
            if score > 0:
                results.append({"document": doc, "score": score})

        results.sort(key=lambda x: x["score"], reverse=True)
        return results

    # ── Context builder ────────────────────────────────────────────────────
    def _build_doc_context(self, doc: Document) -> str:
        """
        Build a rich context block for a document including:
        - Full extracted text
        - AI section summaries
        - All extracted ideas
        """
        parts = []

        if doc.content_text:
            parts.append(f"[Texto extraído]:\n{doc.content_text}")

        for sec in (doc.sections or []):
            sec_parts = []
            if sec.heading:
                sec_parts.append(f"[Análisis IA — {sec.heading}]:")
            if sec.content:
                sec_parts.append(sec.content)

            ideas = [idea.main_idea for idea in (sec.ideas or []) if idea.main_idea]
            if ideas:
                sec_parts.append("[Ideas extraídas]:\n" + "\n".join(f"• {i}" for i in ideas))

            if sec_parts:
                parts.append("\n".join(sec_parts))

        return "\n\n".join(parts)

    # ── Hybrid search (entry point) ────────────────────────────────────────
    def hybrid_search(self, query: str):
        """
        Returns list of context dicts for the top matching documents.
        Each dict has: text, doc_name, doc_id, section_id, score
        """
        # Semantic results (section-level, only when embeddings available)
        sem_results = self._semantic_search(query, top_k=3)
        sem_doc_ids = {res["section"].document_id for res in sem_results}

        # Document-level keyword search
        doc_results = self._find_matching_docs(query)

        chunks = []
        seen_doc_ids = set()

        # Add semantic matches first
        for res in sem_results:
            sec = res["section"]
            if sec.document_id in seen_doc_ids:
                continue
            seen_doc_ids.add(sec.document_id)
            doc = sec.document
            chunks.append({
                "text": self._build_doc_context(doc),
                "doc_name": doc.filename,
                "doc_id": doc.id,
                "section_id": sec.id,
                "score": res["score"] + 1.0,  # semantic gets a big boost
                "method": "semantic"
            })

        # Add keyword matches
        for res in doc_results[:6]:  # cap at top 6 docs
            doc = res["document"]
            if doc.id in seen_doc_ids:
                continue
            seen_doc_ids.add(doc.id)
            # Find the best section for citation
            best_sec_id = None
            if doc.sections:
                best_sec_id = doc.sections[0].id
            chunks.append({
                "text": self._build_doc_context(doc),
                "doc_name": doc.filename,
                "doc_id": doc.id,
                "section_id": best_sec_id,
                "score": res["score"],
                "method": "keyword"
            })

        chunks.sort(key=lambda x: x["score"], reverse=True)
        return chunks[:5]  # Send top 5 docs max to LLM

    # ── Answer generation (RAG) ────────────────────────────────────────────
    def answer_query(self, query: str):
        chunks = self.hybrid_search(query)

        if not chunks:
            return {
                "answer": "⚠️ Esta información no está disponible en los documentos consultados.",
                "citations": []
            }

        context_parts = []
        citations = []
        for i, chunk in enumerate(chunks):
            context_parts.append(
                f"=== Fuente [{i+1}]: {chunk['doc_name']} ===\n{chunk['text']}"
            )
            if chunk.get("section_id"):
                citations.append({
                    "source_id": i + 1,
                    "document_id": chunk["doc_id"],
                    "document_name": chunk["doc_name"],
                    "section_id": chunk["section_id"],
                    "score": round(chunk["score"], 3)
                })

        context_text = "\n\n".join(context_parts)

        system_prompt = """Eres un asistente de consulta documental. Tu función es responder preguntas basándote en los documentos proporcionados.

REGLAS:
1. Responde ÚNICAMENTE con información que provenga de los documentos. No inventes hechos, procesos ni datos que no estén documentados.
2. Si en los documentos existe una REGLA o CONDICIÓN (ej. 'si la calificación es menor a X, entonces Y'), SÍ PUEDES aplicarla al valor específico que el usuario menciona en su pregunta. Esto es aplicar lógica documentada, no inventar.
3. Si la información NO existe en ningún documento, responde: "⚠️ Esta información no está disponible en los documentos consultados."
4. Si está PARCIALMENTE, responde lo que hay y señala qué falta.
5. Cita siempre la fuente con [número] y, si es una regla/disposición, cítala textualmente entre comillas.
6. Sé directo y preciso. No elabores más allá de lo documentado."""

        prompt = f"""DOCUMENTOS DISPONIBLES (incluye texto extraído del archivo, análisis IA y las ideas clave detectadas):
{context_text}

PREGUNTA DEL USUARIO:
{query}

INSTRUCCIÓN FINAL:
- Si en los documentos existe una regla o condición que aplique directamente a lo que pregunta el usuario (por ejemplo, un umbral numérico, un requisito, una sanción), APLÍCALA y explica cómo aplica al caso concreto.
- Si el dato exacto o la regla no existe en ningún documento, responde: "⚠️ Esta información no está disponible en los documentos consultados."
- No inventes información. Solo aplica lo que está escrito.

RESPUESTA:"""

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": prompt}
            ]
        }

        # Solo hacemos la llamada a OpenRouter si disponemos de una API key válida.
        if self.api_key and self.api_key != "your_openrouter_api_key_here":
            try:
                response = requests.post(
                    "https://openrouter.ai/api/v1/chat/completions",
                    headers=headers,
                    json=payload,
                    timeout=90
                )
                # Si la API responde con 402 (pago requerido) devolvemos el contexto sin LLM.
                if response.status_code == 402:
                    answer_text = (
                        "⚠️ La clave OpenRouter no tiene crédito disponible. "
                        "A continuación se presentan los fragmentos más relevantes del documento."
                    )
                else:
                    response.raise_for_status()
                    answer_text = response.json()["choices"][0]["message"]["content"]
            except Exception as e:
                answer_text = f"Error generando respuesta: {str(e)}"
        else:
            # Sin API key o clave placeholder: devolvemos directamente el contexto.
            answer_text = (
                "⚠️ No se encontró una clave válida de OpenRouter. "
                "Se muestra el extracto más relevante de los documentos.\n\n"
                + context_text
            )

        return {
            "answer": answer_text,
            "citations": citations
        }
