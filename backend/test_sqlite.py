#!/usr/bin/env python3
"""Test SQLite connection without external dependencies"""

import sqlite3
import os

# Test 1: SQLite connection (nativo en Python)
try:
    conn = sqlite3.connect(":memory:")  # DB en memoria
    cursor = conn.cursor()
    cursor.execute("CREATE TABLE test (id INTEGER, name TEXT)")
    cursor.execute("INSERT INTO test VALUES (1, 'test')")
    conn.commit()
    print("✅ SQLite working (built-in)")
    conn.close()
except Exception as e:
    print(f"❌ SQLite error: {e}")

# Test 2: Check if we can import required modules
try:
    import fastapi
    import sqlalchemy
    import sentence_transformers
    print("✅ All Python modules imported successfully")
except ImportError as e:
    print(f"❌ Import error: {e}")

print("\n🎯 Next step: Run 'python -m uvicorn main:app --reload'")