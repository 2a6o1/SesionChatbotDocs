"""Document processing services - LLM analysis, embeddings, relation detection."""

import json
import numpy as np
import httpx
from typing import List, Dict, Optional

try:
    import fitz  # PyMuPDF
except ImportError:
    fitz = None


def analyze_with_llm(text: str, api_key: str, model: str = "google/gemini-2.5-flash") -> Dict:
    """
    Send text to OpenRouter LLM and extract structured analysis:
    heading, summary, key_ideas, tags
    """
    base_url = "https://openrouter.ai/api/v1/chat/completions"

    prompt = f"""Analiza el siguiente texto y extrae la información en formato JSON estricto.

Texto a analizar:
---
{text[:3000]}
---

Responde SOLO con este formato JSON (sin texto extra):
{{
  "heading": "Un título conciso que resuma el tema principal",
  "summary": "Un resumen de 2-3 oraciones del contenido",
  "key_ideas": ["idea 1", "idea 2", "idea 3", "idea 4"],
  "tags": ["tag1", "tag2", "tag3"]
}}

Reglas:
- key_ideas: exactamente 3-5 ideas principales extraídas del texto
- tags: 3-6 categorías o temas relevantes
- Todo en español"""

    payload = {
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": "Eres un analista experto en extracción de ideas y conceptos de textos. Responde siempre en formato JSON válido."
            },
            {
                "role": "user",
                "content": prompt
            }
        ],
        "temperature": 0.3,
        "max_tokens": 1000,
    }

    headers = {
        "Authorization": f"Bearer {api_key}",
        "HTTP-Referer": "https://sessionyy.local",
        "X-Title": "Session YY",
        "Content-Type": "application/json",
    }

    response = httpx.post(
        base_url,
        json=payload,
        headers=headers,
        timeout=120.0,
    )
    if response.status_code != 200:
        print(f"[OpenRouter Error] {response.status_code}: {response.text}")
    response.raise_for_status()

    result = response.json()
    content = result["choices"][0]["message"]["content"]

    # Try to parse JSON from response
    try:
        # Strip markdown syntax if present
        content_clean = content.strip()
        if content_clean.startswith('```json'):
            content_clean = content_clean[7:]
        elif content_clean.startswith('```'):
            content_clean = content_clean[3:]
        if content_clean.endswith('```'):
            content_clean = content_clean[:-3]
            
        data = json.loads(content_clean.strip())
    except json.JSONDecodeError:
        # Fallback: try to find JSON block in response
        import re
        match = re.search(r'\{.*\}', content, re.DOTALL)
        if match:
            try:
                data = json.loads(match.group())
            except Exception:
                data = None
        else:
            data = None
            
        if not data:
            data = {
                "heading": "Sin analizar",
                "summary": text[:200],
                "key_ideas": [text.split(".")[0][:60] + "..."],
                "tags": ["sin-analizar"],
            }

    # Ensure fallback for missing fields
    data.setdefault("heading", "Sección")
    data.setdefault("summary", text[:200])
    data.setdefault("key_ideas", [text[:60] + "..."])
    data.setdefault("tags", ["documento"])

    return data


def analyze_image_with_llm(base64_data: str, mime_type: str, instructions: str, api_key: str, model: str = "google/gemini-2.5-flash") -> Dict:
    """
    Multimodal OpenRouter request to analyze an image.
    """
    base_url = "https://openrouter.ai/api/v1/chat/completions"

    prompt = f"""Analiza exhaustivamente la imagen proporcionada.
El usuario ha añadido estas instrucciones adicionales sobre qué observar: '{instructions}'

Genera un reporte detallado transformando la información visual en Base de Conocimiento estructurada en español.
Responde SOLO con este formato JSON estricto (no añadas explicaciones fuera del JSON):
{{
  "heading": "Un título conciso para el archivo / imagen",
  "summary": "Resumen completo y extenso (varios párrafos si es necesario) de todo el contenido visual, transcribiendo diagramas o texto vital visible.",
  "key_ideas": ["idea atómica 1: detalle", "idea atómica 2: detalle"],
  "tags": ["tag1", "tag2"]
}}

Reglas clave:
- Si es un gráfico, extrae tendencias numéricas al summary.
- Si es un mapa mental, extrae cada nodo principal como una 'idea' en la lista key_ideas.
- El JSON debe ser parseable."""

    payload = {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{base64_data}"}}
                ]
            }
        ],
        "temperature": 0.4,
        "max_tokens": 4000
    }

    headers = {
        "Authorization": f"Bearer {api_key}",
        "HTTP-Referer": "https://populis.local",
        "X-Title": "Populis AI",
        "Content-Type": "application/json",
    }

    response = httpx.post(
        base_url,
        json=payload,
        headers=headers,
        timeout=180.0,
    )
    
    if response.status_code != 200:
        raise Exception(f"OpenRouter Error: {response.status_code} {response.text}")
        
    result = response.json()
    content = result["choices"][0]["message"]["content"]

    try:
        content_clean = content.strip()
        if content_clean.startswith('```json'):
            content_clean = content_clean[7:]
        elif content_clean.startswith('```'):
            content_clean = content_clean[3:]
        if content_clean.endswith('```'):
            content_clean = content_clean[:-3]
            
        data = json.loads(content_clean.strip())
    except json.JSONDecodeError:
        import re
        match = re.search(r'\{.*\}', content, re.DOTALL)
        if match:
            try:
                data = json.loads(match.group())
            except Exception:
                data = None
        else:
            data = None
            
    if not data:
        data = {
            "heading": "Análisis de Imagen Fallido",
            "summary": "No se pudo parsear el resultado de la imagen.",
            "key_ideas": ["Error de procesamiento visual"],
            "tags": ["error"]
        }

    data.setdefault("heading", "Archivo Visual")
    data.setdefault("summary", "Sin texto detectado.")
    data.setdefault("key_ideas", ["Sin ideas claras."])
    data.setdefault("tags", ["imagen"])

    return data

def generate_synthesis_pdf(context: str, instruction: str, insight_result: str, api_key: str, model: str = "google/gemini-2.5-flash") -> str:
    """Generates a markdown synthesis optimized for PDF viewing."""
    prompt = f"""El usuario ha solicitado una 'Síntesis PDF' sobre una conversación y contexto analizado.
Tu tarea es generar un documento FINAL, elegantemente estructurado en formato Markdown, que resuma todo el valor extraído.

Contexto base:
{context[:15000]}

Análisis previo de la IA (Insight):
{insight_result[:10000]}

Instrucción original del usuario:
{instruction}

Instrucción actual: Genera un reporte exhaustivo, narrativo y muy bien formateado en Markdown. Usa # para título principal, ## para secciones. Incluye listas, negritas y citas si es necesario. NO devuelvas JSON. Devuelve SOLO texto Markdown listo para imprimirse en PDF."""
    
    headers = {"Authorization": f"Bearer {api_key}", "HTTP-Referer": "https://populis.local", "X-Title": "Populis AI"}
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": "Eres un redactor ejecutivo. Escribes documentos Markdown profesionales estandarizados para impresión."},
            {"role": "user", "content": prompt}
        ],
        "temperature": 0.5,
        "max_tokens": 4000,
    }
    res = httpx.post("https://openrouter.ai/api/v1/chat/completions", headers=headers, json=payload, timeout=90.0)
    res.raise_for_status()
    return res.json()["choices"][0]["message"]["content"]

def generate_presentation_pptx(context: str, instruction: str, insight_result: str, api_key: str, model: str = "google/gemini-2.5-flash") -> Dict:
    """Generates a structured JSON array of slides."""
    prompt = f"""El usuario ha solicitado una 'Presentación' (diapositivas) sobre la conversación actual.
Tu tarea es destilar la información clave en formato de diapositivas y devolver UNICAMENTE un objeto JSON estructurado.

Contexto base:
{context[:15000]}

Análisis previo de la IA:
{insight_result[:10000]}

Instrucciones: Crea una presentación lógica de entre 3 a 10 diapositivas.
Responde estrictamente con el siguiente JSON (ningún texto exterior):
{{
  "presentation_title": "Título del tema principal",
  "slides": [
    {{
      "title": "Título de la diapositiva",
      "bullet_points": ["Punto 1", "Punto 2"]
    }}
  ]
}}"""

    headers = {"Authorization": f"Bearer {api_key}", "HTTP-Referer": "https://populis.local", "X-Title": "Populis AI"}
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": "Eres un experto creador de presentaciones. Devuelves estrictamente JSON puro sin bloques de código ni texto adicional."},
            {"role": "user", "content": prompt}
        ],
        "temperature": 0.3,
        "max_tokens": 3000,
    }
    res = httpx.post("https://openrouter.ai/api/v1/chat/completions", headers=headers, json=payload, timeout=90.0)
    res.raise_for_status()
    
    text = res.json()["choices"][0]["message"]["content"]
    text = text.replace('```json', '').replace('```', '').strip()
    return json.loads(text)


def generate_insight_from_nodes(context: str, instruction: str, api_key: str, model: str = "google/gemini-2.5-flash", images: List[Dict] = None) -> Dict:
    """
    Send combined context from nodes and user instructions to OpenRouter to generate an insight report, optional chart, and new ideas.
    Now supports multimodal input (images) if provided.
    """
    base_url = "https://openrouter.ai/api/v1/chat/completions"

    prompt = f"""El usuario ha seleccionado fragmentos de su base de conocimiento y proporciona una instrucción. 
Genera un resultado en estricto formato JSON integrando los datos solicitados.

Contexto seleccionado (fragmentos de documentos y grafos):
---
{context[:20000]}
---

Instrucción del usuario:
{instruction}

Debes responder SOLO con este formato JSON estricto (no añadas explicaciones en texto fuera del JSON):
{{
  "report": "Texto rico en formato Markdown analizando y respondiendo a la instrucción basándote en el contexto.",
  "chart": {{
     "type": "bar|line|pie",
     "x_label": "etiqueta eje X",
     "y_label": "etiqueta eje Y",
     "data": [
        {{"name": "Dato 1", "value": 10}},
        {{"name": "Dato 2", "value": 25}}
     ]
  }},
  "new_ideas": [
     {{"title": "Idea nueva 1", "content": "descripción", "tags": ["tag1"]}}
  ]
}}

Reglas clave:
1. El campo "chart" es MUY RECOMENDADO. Busca activamente cualquier dato numérico, métrica, porcentaje o comparación temporal en el contexto. 
2. Si encuentras datos para graficar, diseña una gráfica apropiada ("bar", "line" o "pie"). Rellena "data" con "name" (string) y "value" (number). 
3. Si NO hay absolutamente nada que cuantificar, pon "chart": null.
4. En "new_ideas", destila entre 1 y 5 conclusiones que merezcan ser guardadas de vuelta en la base de datos (nodos nuevos).
5. Evita errores de parsing. Todo texto interno debe escapar comillas correctamente. Las comillas dobles dentro del markdown "report" deben escaparse con diagonal invertida."""

    # Construct content for the user message
    user_content = [{"type": "text", "text": prompt}]
    if images:
        for img in images:
            user_content.append({
                "type": "image_url",
                "image_url": {
                    "url": img["url"]
                }
            })

    payload = {
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": "Eres un motor analítico avanzado de grafos de conocimiento. Entregas JSON matemáticamente preciso y estructurado."
            },
            {
                "role": "user",
                "content": user_content
            }
        ],
        "temperature": 0.4,
        "max_tokens": 3000,
    }

    headers = {
        "Authorization": f"Bearer {api_key}",
        "HTTP-Referer": "https://populis.local",
        "X-Title": "Populis AI",
        "Content-Type": "application/json",
    }

    response = httpx.post(
        base_url,
        json=payload,
        headers=headers,
        timeout=180.0,
    )
    
    if response.status_code != 200:
        raise Exception(f"OpenRouter Error: {response.status_code} {response.text}")
        
    result = response.json()
    content = result["choices"][0]["message"]["content"]

    try:
        content_clean = content.strip()
        if content_clean.startswith('```json'):
            content_clean = content_clean[7:]
        elif content_clean.startswith('```'):
            content_clean = content_clean[3:]
        if content_clean.endswith('```'):
            content_clean = content_clean[:-3]
            
        data = json.loads(content_clean.strip())
    except json.JSONDecodeError:
        import re
        match = re.search(r'\{.*\}', content, re.DOTALL)
        if match:
            try:
                data = json.loads(match.group())
            except Exception:
                data = {"report": "No se pudo formatear el contenido de la IA en estructurado.", "chart": None, "new_ideas": []}
        else:
            data = {"report": "No se recibió un resultado estructurado válido", "chart": None, "new_ideas": []}

    data.setdefault("report", "Sin reporte generado.")
    data.setdefault("chart", None)
    data.setdefault("new_ideas", [])

    return data


class EmbeddingGenerator:
    """Generate sentence embeddings for text similarity comparison."""

    def __init__(self):
        try:
            from sentence_transformers import SentenceTransformer
            self.model = SentenceTransformer('all-MiniLM-L6-v2')
            self.available = True
        except Exception:
            print("Warning: sentence-transformers not available. Using fallback embeddings.")
            self.model = None
            self.available = False

    def generate(self, text: str) -> List[float]:
        if self.available and self.model:
            return self.model.encode(text).tolist()
        # Fallback: simple hash-based embedding (not comparable, just placeholder)
        import hashlib
        h = hashlib.sha256(text.encode()).hexdigest()
        return [int(h[i:i+4], 16) / 65536.0 for i in range(0, 64, 4)]


class RelationDetector:
    """Detect relationships between ideas using cosine similarity."""

    def __init__(self, threshold: float = 0.75):
        self.threshold = threshold

    def find_relations(self, new_embedding: List[float], existing_embeddings: List[tuple]) -> List[Dict]:
        """Compare new embedding against existing and return matches above threshold."""
        if not existing_embeddings:
            return []
        new_vec = np.array(new_embedding)
        relations = []
        for idea_id, old_embedding in existing_embeddings:
            old_vec = np.array(old_embedding)
            norm_new = np.linalg.norm(new_vec)
            norm_old = np.linalg.norm(old_vec)
            if norm_new == 0 or norm_old == 0:
                continue
            similarity = np.dot(new_vec, old_vec) / (norm_new * norm_old)
            if similarity >= self.threshold:
                relations.append({
                    "target_idea_id": idea_id,
                    "confidence": float(similarity),
                })
        return relations
