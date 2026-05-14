"""
File watcher for Session YY.
Monitors a directory for new .txt and .pdf files and uploads them
automatically to the backend API for processing.

Usage:
    python3 file_watcher.py [directory_to_watch]

Default directory: ~/Documents/session_yy_inbox (created automatically)
"""

import os
import sys
import time
import hashlib
import threading
import httpx
from pathlib import Path

from watchdog.observers import Observer
from watchdog.events import FileSystemEventHandler

# === Configuration ===
API_URL = os.getenv("SESSION_YY_API_URL", "http://localhost:8000/upload")
WATCHED_DIR = os.getenv(
    "SESSION_YY_WATCH_DIR",
    str(Path.home() / "Documents" / "session_yy_inbox"),
)
SUPPORTED_EXTENSIONS = {".txt", ".pdf"}
DEBOUNCE_SECONDS = 2  # wait before uploading to avoid partial files

# Global tracking
_pending = {}        # filename -> debounce timer
_upload_lock = threading.Lock()
_processed = {}      # filename -> file hash (detect real changes)


def _file_hash(path: str) -> str:
    """Quick hash to detect if file content actually changed."""
    try:
        return hashlib.md5(Path(path).read_bytes()).hexdigest()
    except Exception:
        return ""


def _debounced_upload(path: str, filename: str):
    """Debounce: schedule upload after DEBOUNCE_SECONDS."""
    # Cancel any pending timer for this file
    if filename in _pending:
        return  # already scheduled, skip

    _pending[filename] = True

    # Wait for file to finish writing
    time.sleep(DEBOUNCE_SECONDS)

    _pending.pop(filename, None)
    _do_upload(path, filename)


def _do_upload(path: str, filename: str):
    """Actually upload the file to the API."""
    current_hash = _file_hash(path)

    # Skip if same content already uploaded
    with _upload_lock:
        if _processed.get(filename) == current_hash:
            print(f"[watcher] SKIP {filename} (unchanged)")
            return

    with _upload_lock:
        _uploaded_count = len(_processed)

    try:
        with open(path, "rb") as f:
            files = {"file": (filename, f, "application/octet-stream")}
            response = httpx.post(API_URL, files=files, timeout=120.0)

        if response.status_code == 200:
            result = response.json()
            with _upload_lock:
                _processed[filename] = current_hash
            print(
                f"[watcher] OK #{_uploaded_count + 1}  {filename} -> "
                f"status={result.get('status')}, sections={result.get('sections_count', '?')}"
            )
        else:
            print(
                f"[watcher] FAIL {filename} HTTP {response.status_code}: "
                f"{response.text[:200]}"
            )
    except Exception as e:
        print(f"[watcher] ERROR {filename}: {e}")


class DocumentUploadHandler(FileSystemEventHandler):
    """Upload new/modified .txt and .pdf files to the backend API."""

    def _should_process(self, path: str) -> bool:
        ext = Path(path).suffix.lower()
        return ext in SUPPORTED_EXTENSIONS

    def _schedule(self, path: str):
        if not self._should_process(path):
            return
        filename = Path(path).name
        # Thread-safe debounce scheduling
        threading.Thread(
            target=_debounced_upload, args=(path, filename), daemon=True
        ).start()

    def on_created(self, event):
        if event.is_directory:
            return
        print(f"[watcher] created: {Path(event.src_path).name}")
        self._schedule(event.src_path)

    def on_modified(self, event):
        if event.is_directory:
            return
        print(f"[watcher] modified: {Path(event.src_path).name}")
        self._schedule(event.src_path)

    def on_moved(self, event):
        if event.is_directory:
            return
        print(f"[watcher] moved: {Path(event.dest_path).name}")
        self._schedule(event.dest_path)


def ensure_watch_dir(path: str):
    os.makedirs(path, exist_ok=True)
    print(f"[watcher] Monitoring: {path}")


def main():
    watch_dir = sys.argv[1] if len(sys.argv) > 1 else WATCHED_DIR
    ensure_watch_dir(watch_dir)

    handler = DocumentUploadHandler()
    observer = Observer()
    observer.schedule(handler, watch_dir, recursive=False)
    observer.start()

    print(f"[watcher] Started. Watching: {watch_dir}")
    print(f"[watcher] API: {API_URL}")
    print(f"[watcher] Extensions: {', '.join(SUPPORTED_EXTENSIONS)}")
    print("[watcher] Press Ctrl+C to stop\n")

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("\n[watcher] Stopping...")
        observer.stop()
    observer.join()


if __name__ == "__main__":
    main()
