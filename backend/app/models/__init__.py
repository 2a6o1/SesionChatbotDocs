from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, JSON
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

Base = declarative_base()


class Document(Base):
    __tablename__ = "documents"
    id = Column(Integer, primary_key=True, index=True)
    filename = Column(String(255), nullable=False)
    content_text = Column(Text)
    status = Column(String(50), default="pending")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    doc_metadata = Column(JSON)

    sections = relationship("Section", back_populates="document", cascade="all, delete-orphan")


class Section(Base):
    __tablename__ = "sections"
    id = Column(Integer, primary_key=True, index=True)
    document_id = Column(Integer, ForeignKey("documents.id"))
    heading = Column(String(500))
    content = Column(Text)
    embedding = Column(JSON)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    document = relationship("Document", back_populates="sections")
    ideas = relationship("Idea", back_populates="section", cascade="all, delete-orphan")


class Idea(Base):
    __tablename__ = "ideas"
    id = Column(Integer, primary_key=True, index=True)
    section_id = Column(Integer, ForeignKey("sections.id"))
    main_idea = Column(Text, nullable=False)
    tags = Column(JSON)
    embedding = Column(JSON)
    confidence = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    section = relationship("Section", back_populates="ideas")
    # outgoing relations as source
    source_relations = relationship("Relation",
                                    back_populates="source_idea",
                                    foreign_keys="Relation.source_idea_id",
                                    cascade="all, delete-orphan")
    # incoming relations as target
    target_relations = relationship("Relation",
                                    back_populates="target_idea",
                                    foreign_keys="Relation.target_idea_id")


class Relation(Base):
    __tablename__ = "relations"
    id = Column(Integer, primary_key=True, index=True)
    source_idea_id = Column(Integer, ForeignKey("ideas.id"))
    target_idea_id = Column(Integer, ForeignKey("ideas.id"))
    relation_type = Column(String(50))
    confidence = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    source_idea = relationship("Idea", back_populates="source_relations", foreign_keys=[source_idea_id])
    target_idea = relationship("Idea", back_populates="target_relations", foreign_keys=[target_idea_id])


class SavedInsight(Base):
    __tablename__ = "saved_insights"
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    content = Column(Text, nullable=False)
    prompt = Column(Text)
    model_used = Column(String(100))
    context_nodes = Column(JSON)  # stores node IDs/names used as context
    created_at = Column(DateTime(timezone=True), server_default=func.now())
