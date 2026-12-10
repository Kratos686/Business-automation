from flask import Flask, request, jsonify, Response, stream_with_context, send_from_directory
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge
from flask_cors import CORS
import ollama
from pathlib import Path
import sys
import base64
import io
import tempfile
import os
import json
import logging
import sqlite3
import subprocess
import re
import threading
from datetime import datetime, timezone
from contextlib import contextmanager
from ipaddress import ip_address
from urllib.parse import urlparse
from pathlib import PurePosixPath
from zipfile import BadZipFile, ZipFile
from xml.etree import ElementTree

try:
    import speech_recognition as sr
except ImportError:
    sr = None

try:
    from imageio_ffmpeg import get_ffmpeg_exe
    FFMPEG_EXE = get_ffmpeg_exe()
except Exception:
    FFMPEG_EXE = None

# Ensure root project package imports work when running backend/server.py directly
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from brain.ai import ask_ameera, stream_ameera
from brain.settings import DEFAULT_MODEL
from voice.piper_tts import synthesize_wav as synthesize_piper_wav

BASE_DIR = Path(__file__).resolve().parent.parent
_TTS_SENTENCE_BOUNDARY = re.compile(r"[.!?]+[\"'’”)]*\s+|\n+")
_TTS_MAX_CHUNK_CHARS = 180


def _extract_tts_chunks(buffer, final=False):
    chunks = []
    remaining = buffer
    while remaining:
        boundary = _TTS_SENTENCE_BOUNDARY.search(remaining)
        if boundary:
            segment = remaining[:boundary.end()].strip()
            if segment:
                chunks.append(segment)
            remaining = remaining[boundary.end():]
            continue

        if not final and len(remaining) <= _TTS_MAX_CHUNK_CHARS:
            break

        split_at = remaining.rfind(' ', 0, _TTS_MAX_CHUNK_CHARS + 1)
        if split_at < _TTS_MAX_CHUNK_CHARS // 2:
            split_at = min(_TTS_MAX_CHUNK_CHARS, len(remaining))
        segment = remaining[:split_at].strip()
        if segment:
            chunks.append(segment)
        remaining = remaining[split_at:].lstrip()

    if final and remaining.strip():
        chunks.append(remaining.strip())
        remaining = ''

    return chunks, remaining

app = Flask(
    __name__,
    static_folder=str(BASE_DIR / "frontend"),
    static_url_path=""
)
CORS(app)
app.config['PROPAGATE_EXCEPTIONS'] = True
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024
app.logger.setLevel(logging.DEBUG)
logging.basicConfig(level=logging.DEBUG)
logging.getLogger('werkzeug').setLevel(logging.DEBUG)


@app.errorhandler(Exception)
def handle_exception(e):
    if isinstance(e, RequestEntityTooLarge):
        return jsonify({
            'error': 'file_too_large',
            'message': 'The total upload must be 16 MB or smaller.'
        }), 413
    if isinstance(e, HTTPException):
        return jsonify({
            'error': 'http_error',
            'message': e.description
        }), e.code or 500
    app.logger.exception('Unhandled exception during request')
    response = jsonify({
        'error': 'internal_server_error',
        'message': str(e)
    })
    response.status_code = 500
    return response


@app.before_request
def log_request_info():
    raw_data = b''
    try:
        raw_data = request.get_data()
        try:
            body_text = raw_data.decode('utf-8', errors='replace')
        except Exception:
            body_text = '<binary body>'
    except Exception as exc:
        body_text = f'<unable to read body: {exc}>'
    app.logger.debug('Incoming request %s %s from %s', request.method, request.path, request.remote_addr)
    app.logger.debug('Headers: %s', dict(request.headers))
    if (
        request.mimetype == 'multipart/form-data'
        or request.path in ('/chat', '/chat/stream', '/chat/regenerate')
        or request.path.startswith('/settings/')
    ):
        app.logger.debug('Request body omitted from log; body length=%s', len(raw_data))
    elif body_text:
        app.logger.debug('Body length=%s, truncated body=%s', len(raw_data), body_text[:2000])


@app.route('/_health', methods=['GET'])
def health():
    return jsonify({'status': 'ok'})


_voice_transcription_model = None
_voice_transcription_model_lock = threading.Lock()


def transcribe_voice_audio_file(file_path):
    global _voice_transcription_model
    if _voice_transcription_model is None:
        with _voice_transcription_model_lock:
            if _voice_transcription_model is None:
                os.environ['HF_HUB_OFFLINE'] = '1'
                from faster_whisper import WhisperModel
                _voice_transcription_model = WhisperModel(
                    'tiny',
                    device='cpu',
                    compute_type='int8'
                )

    segments, _ = _voice_transcription_model.transcribe(
        file_path,
        beam_size=3,
        vad_filter=True
    )
    return ' '.join(segment.text.strip() for segment in segments).strip()


@app.route('/voice/transcribe', methods=['GET', 'POST'])
def transcribe_voice():
    if request.method == 'GET':
        return jsonify({'status': 'ready'})

    audio_file = request.files.get('audio')
    if audio_file is None:
        return jsonify({
            'error': 'missing_audio',
            'message': 'Record audio before requesting transcription.'
        }), 400

    extension = Path(audio_file.filename or '').suffix.lower()
    supported_extensions = {'.flac', '.m4a', '.mp3', '.mp4', '.ogg', '.wav', '.webm'}
    if extension not in supported_extensions:
        return jsonify({
            'error': 'unsupported_audio',
            'message': 'The microphone recording format is not supported.'
        }), 415

    temp_fd, audio_path = tempfile.mkstemp(suffix=extension)
    os.close(temp_fd)
    try:
        audio_file.save(audio_path)
        if os.path.getsize(audio_path) == 0:
            return jsonify({'transcript': ''})

        transcript = transcribe_voice_audio_file(audio_path)
        return jsonify({'transcript': transcript})
    except ImportError:
        app.logger.exception('Local voice transcription dependency is unavailable')
        return jsonify({
            'error': 'transcription_unavailable',
            'message': 'Local voice transcription requires faster-whisper in the server Python environment.'
        }), 503
    except Exception:
        app.logger.exception('Local voice transcription failed')
        return jsonify({
            'error': 'transcription_failed',
            'message': 'AMEERA could not transcribe that recording. Please try again.'
        }), 500
    finally:
        try:
            os.remove(audio_path)
        except OSError as exc:
            app.logger.warning('Failed to remove voice recording %s: %s', audio_path, exc)


@app.route("/")
def home():
 return send_from_directory(app.static_folder, "legacy.html")

MEMORY_FILE = BASE_DIR / "memory" / "ameera_memory.json"
CHAT_DATABASE_PATH = BASE_DIR / "memory" / "ameera_chats.sqlite3"

SYSTEM_PROMPT_FILE = BASE_DIR / "prompts" / "system_prompt.txt"
SYSTEM_PROMPT = SYSTEM_PROMPT_FILE.read_text(encoding="utf-8")

chat_history = []
conversation_histories = {'default': chat_history}
MAX_CHAT_HISTORY_ENTRIES = 8
# Reduce stored history to improve latency on context passing
MAX_CHAT_HISTORY_ENTRIES = 6
MAX_CONVERSATION_HISTORIES = 100
PROJECT_FILE_ROOTS = (
    'automation',
    'backend',
    'brain',
    'docs',
    'frontend',
    'hardware',
    'prompts',
    'tools',
    'vision',
    'voice'
)
PROJECT_FILE_EXTENSIONS = {'.bat', '.css', '.html', '.js', '.json', '.md', '.py', '.txt', '.xml', '.yaml', '.yml'}
MAX_PROJECT_FILE_BYTES = 512 * 1024


def _is_local_settings_request():
    try:
        if not ip_address(request.remote_addr).is_loopback:
            return False
    except ValueError:
        return False

    origin = request.headers.get('Origin')
    if not origin:
        return True
    try:
        return urlparse(origin).hostname in {'localhost', '127.0.0.1', '::1'}
    except ValueError:
        return False


def _resolve_project_file(relative_path):
    if not isinstance(relative_path, str) or not relative_path or '\\' in relative_path:
        raise ValueError('Choose a project source file.')

    relative = PurePosixPath(relative_path)
    parts = relative.parts
    if (
        relative.is_absolute()
        or len(parts) < 2
        or any(part in ('', '.', '..') or part.startswith('.') for part in parts)
        or parts[0] not in PROJECT_FILE_ROOTS
        or Path(parts[-1]).suffix.lower() not in PROJECT_FILE_EXTENSIONS
    ):
        raise ValueError('That path is not available in the read-only project browser.')

    project_root = BASE_DIR.resolve(strict=True)
    allowed_root = (BASE_DIR / parts[0]).resolve(strict=True)
    allowed_root.relative_to(project_root)
    file_path = BASE_DIR.joinpath(*parts).resolve(strict=True)
    file_path.relative_to(allowed_root)
    if not file_path.is_file():
        raise FileNotFoundError(relative_path)
    return file_path


def _is_listable_project_file(file_path, root_path):
    if (
        file_path.name.startswith('.')
        or file_path.suffix.lower() not in PROJECT_FILE_EXTENSIONS
        or file_path.is_symlink()
    ):
        return False
    try:
        project_root = BASE_DIR.resolve(strict=True)
        resolved_root = root_path.resolve(strict=True)
        resolved_root.relative_to(project_root)
        file_path.resolve(strict=True).relative_to(resolved_root)
        return file_path.stat().st_size <= MAX_PROJECT_FILE_BYTES
    except (OSError, ValueError):
        return False


def load_saved_memory():
    try:
        if MEMORY_FILE.exists():
            return json.loads(MEMORY_FILE.read_text(encoding="utf-8"))
    except Exception as e:
        app.logger.warning('Failed to load saved memory: %s', e)
    return []


def save_memory_entry(entry):
    memory_list = load_saved_memory()
    memory_list.append(entry)
    try:
        MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)
        MEMORY_FILE.write_text(json.dumps(memory_list, indent=2, ensure_ascii=False), encoding="utf-8")
        return True
    except Exception as e:
        app.logger.error('Failed to save memory entry: %s', e)
        return False


def delete_memory_entries(text):
    if not text:
        return 0
    memory_list = load_saved_memory()
    filtered = [entry for entry in memory_list if entry.get('content') != text]
    if len(filtered) == len(memory_list):
        return 0
    try:
        MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)
        MEMORY_FILE.write_text(json.dumps(filtered, indent=2, ensure_ascii=False), encoding="utf-8")
        return len(memory_list) - len(filtered)
    except Exception as e:
        app.logger.error('Failed to delete memory entry: %s', e)
        return 0

AVAILABLE_MODELS = (DEFAULT_MODEL,)
MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
MAX_DOCUMENT_TEXT_CHARS = 100_000
MAX_DOCUMENT_UPLOADS = 20
MAX_HISTORY_MESSAGE_CHARS = 100_000
MAX_SAVED_CONVERSATION_MESSAGES = 5000
_CHAT_DATABASE_SCHEMA_PATHS = set()
_CHAT_DATABASE_SCHEMA_LOCK = threading.Lock()


def choose_model(text, requested_model=None):
    if requested_model not in (None, '', 'auto', DEFAULT_MODEL):
        raise ValueError(f'Unsupported model: {requested_model}')
    return DEFAULT_MODEL


def get_conversation_history(conversation_id):
    if conversation_id in conversation_histories:
        return conversation_histories[conversation_id]
    if len(conversation_histories) >= MAX_CONVERSATION_HISTORIES:
        oldest_conversation_id = next(iter(conversation_histories))
        del conversation_histories[oldest_conversation_id]
    history = load_saved_conversation_context(conversation_id)
    conversation_histories[conversation_id] = history
    return history


def sanitize_conversation_history(history):
    if history is None:
        return None
    if isinstance(history, str):
        try:
            history = json.loads(history)
        except json.JSONDecodeError as exc:
            raise ValueError('Conversation history must be valid JSON.') from exc
    if not isinstance(history, list):
        raise ValueError('Conversation history must be a list.')

    sanitized = []
    for message in history[-MAX_CHAT_HISTORY_ENTRIES:]:
        if not isinstance(message, dict) or message.get('role') not in ('user', 'assistant'):
            raise ValueError('Conversation history contains an invalid message.')
        content = message.get('content')
        if not isinstance(content, str):
            raise ValueError('Conversation history messages must contain text.')
        sanitized.append({'role': message['role'], 'content': content[:MAX_HISTORY_MESSAGE_CHARS]})
    return sanitized


def _utc_timestamp():
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def _connect_chat_database():
    database_path = Path(CHAT_DATABASE_PATH)
    database_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(database_path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute('PRAGMA foreign_keys = ON')
    try:
        schema_path = str(database_path.resolve())
        with _CHAT_DATABASE_SCHEMA_LOCK:
            if schema_path not in _CHAT_DATABASE_SCHEMA_PATHS:
                with connection:
                    connection.execute("""
                        CREATE TABLE IF NOT EXISTS conversations (
                            id TEXT PRIMARY KEY,
                            title TEXT NOT NULL,
                            created_at TEXT NOT NULL,
                            updated_at TEXT NOT NULL
                        )
                    """)
                    connection.execute("""
                        CREATE TABLE IF NOT EXISTS conversation_messages (
                            conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                            position INTEGER NOT NULL,
                            role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
                            content TEXT NOT NULL,
                            timestamp TEXT NOT NULL,
                            voice_only INTEGER NOT NULL DEFAULT 0,
                            PRIMARY KEY (conversation_id, position)
                        )
                    """)
                    message_columns = {
                        row['name']
                        for row in connection.execute('PRAGMA table_info(conversation_messages)')
                    }
                    if 'voice_only' not in message_columns:
                        connection.execute(
                            'ALTER TABLE conversation_messages ADD COLUMN voice_only INTEGER NOT NULL DEFAULT 0'
                        )
                    connection.execute("""
                        CREATE TABLE IF NOT EXISTS conversation_context (
                            conversation_id TEXT PRIMARY KEY,
                            history_json TEXT NOT NULL,
                            updated_at TEXT NOT NULL
                        )
                    """)
                _CHAT_DATABASE_SCHEMA_PATHS.add(schema_path)
        with connection:
            yield connection
    finally:
        connection.close()


def load_saved_conversation_context(conversation_id):
    with _connect_chat_database() as connection:
        row = connection.execute(
            'SELECT history_json FROM conversation_context WHERE conversation_id = ?',
            (conversation_id,)
        ).fetchone()
        if row:
            history = json.loads(row['history_json'])
            if not isinstance(history, list):
                raise ValueError('Saved conversation context is invalid.')
            return history

        rows = connection.execute(
            """
            SELECT role, content
            FROM conversation_messages
            WHERE conversation_id = ?
            ORDER BY position DESC
            LIMIT ?
            """,
            (conversation_id, MAX_CHAT_HISTORY_ENTRIES * 2)
        ).fetchall()
    return [
        {'role': row['role'], 'content': row['content']}
        for row in reversed(rows)
    ]


def save_conversation_context(conversation_id, history):
    saved_history = [
        {
            'role': message['role'],
            'content': message['content'][:MAX_HISTORY_MESSAGE_CHARS]
        }
        for message in history[-MAX_CHAT_HISTORY_ENTRIES * 2:]
        if isinstance(message, dict)
        and message.get('role') in ('user', 'assistant')
        and isinstance(message.get('content'), str)
    ]
    with _connect_chat_database() as connection:
        connection.execute(
            """
            INSERT INTO conversation_context (conversation_id, history_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(conversation_id) DO UPDATE SET
                history_json = excluded.history_json,
                updated_at = excluded.updated_at
            """,
            (conversation_id, json.dumps(saved_history, ensure_ascii=False), _utc_timestamp())
        )


def _normalize_saved_messages(messages):
    if not isinstance(messages, list) or len(messages) > MAX_SAVED_CONVERSATION_MESSAGES:
        raise ValueError(f'Conversation messages must be a list of {MAX_SAVED_CONVERSATION_MESSAGES} items or fewer.')

    normalized = []
    now = _utc_timestamp()
    for message in messages:
        if not isinstance(message, dict):
            raise ValueError('Conversation messages must be objects.')
        role = message.get('role')
        if role == 'ai':
            role = 'assistant'
        if role not in ('user', 'assistant'):
            raise ValueError('Conversation messages must have a user or assistant role.')
        content = message.get('content')
        if not isinstance(content, str):
            raise ValueError('Conversation message content must be text.')
        if len(content) > MAX_HISTORY_MESSAGE_CHARS:
            raise ValueError('Conversation messages must be 100,000 characters or fewer.')
        timestamp = message.get('timestamp', now)
        if not isinstance(timestamp, str) or len(timestamp) > 80:
            raise ValueError('Conversation message timestamps must be short text values.')
        normalized.append({
            'role': role,
            'content': content,
            'timestamp': timestamp or now,
            'voiceOnly': message.get('voiceOnly') is True
        })
    return normalized


def save_conversation_record(conversation_id, title, created_at, updated_at, messages):
    with _connect_chat_database() as connection:
        existing = connection.execute(
            'SELECT created_at FROM conversations WHERE id = ?',
            (conversation_id,)
        ).fetchone()
        saved_created_at = created_at or (existing['created_at'] if existing else _utc_timestamp())
        connection.execute(
            """
            INSERT INTO conversations (id, title, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                updated_at = excluded.updated_at
            """,
            (conversation_id, title, saved_created_at, updated_at or _utc_timestamp())
        )
        connection.execute(
            'DELETE FROM conversation_messages WHERE conversation_id = ?',
            (conversation_id,)
        )
        connection.executemany(
            """
            INSERT INTO conversation_messages (conversation_id, position, role, content, timestamp, voice_only)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    conversation_id,
                    position,
                    message['role'],
                    message['content'],
                    message['timestamp'],
                    int(message['voiceOnly'])
                )
                for position, message in enumerate(messages)
            ]
        )
        history = [
            {'role': message['role'], 'content': message['content']}
            for message in messages[-MAX_CHAT_HISTORY_ENTRIES * 2:]
        ]
        if history:
            connection.execute(
                """
                INSERT OR IGNORE INTO conversation_context (conversation_id, history_json, updated_at)
                VALUES (?, ?, ?)
                """,
                (conversation_id, json.dumps(history, ensure_ascii=False), updated_at or _utc_timestamp())
            )
        else:
            connection.execute(
                'DELETE FROM conversation_context WHERE conversation_id = ?',
                (conversation_id,)
            )


def extract_document_text(upload):
    filename = Path(upload.filename or '').name
    extension = Path(filename).suffix.lower()
    if not filename:
        raise ValueError('The uploaded document has no filename.')

    content = upload.read(MAX_DOCUMENT_BYTES + 1)
    if len(content) > MAX_DOCUMENT_BYTES:
        raise ValueError('Documents must be 10 MB or smaller.')
    if not content:
        raise ValueError('The uploaded document is empty.')

    if extension in {
        '.txt', '.md', '.csv', '.json', '.html', '.htm', '.xml',
        '.py', '.js', '.ts', '.tsx', '.jsx', '.css', '.java', '.cs',
        '.go', '.rs', '.sql', '.sh', '.bat', '.yml', '.yaml', '.toml',
        '.ini', '.cfg', '.log'
    }:
        try:
            text = content.decode('utf-8-sig')
        except UnicodeDecodeError:
            text = content.decode('cp1252', errors='replace')
    elif extension == '.pdf':
        try:
            from pypdf import PdfReader
            from pypdf.errors import PdfReadError
        except ImportError as exc:
            raise ValueError('PDF support is unavailable. Install the documents requirements first.') from exc

        try:
            reader = PdfReader(io.BytesIO(content), strict=False)
            text = '\n'.join(page.extract_text() or '' for page in reader.pages)
        except (PdfReadError, OSError, ValueError) as exc:
            raise ValueError('The PDF document is invalid or unreadable.') from exc
    elif extension in {'.docx', '.xlsx', '.pptx'}:
        try:
            with ZipFile(io.BytesIO(content)) as archive:
                if sum(item.file_size for item in archive.infolist()) > MAX_DOCUMENT_BYTES * 4:
                    raise ValueError('The extracted document content is too large.')
                text = extract_office_text(archive, extension)
        except (BadZipFile, KeyError, ElementTree.ParseError) as exc:
            raise ValueError('The Office document is invalid or damaged.') from exc
    else:
        raise ValueError('Supported files include PDF, Office documents, common text formats, and source-code files.')

    text = text.strip()
    if not text:
        raise ValueError('No readable text was found in the document.')
    return filename, text[:MAX_DOCUMENT_TEXT_CHARS]


def extract_document_attachments(uploads):
    files = [upload for upload in uploads if upload and upload.filename]
    if len(files) > MAX_DOCUMENT_UPLOADS:
        raise ValueError(f'Attach no more than {MAX_DOCUMENT_UPLOADS} documents at a time.')

    attachments = []
    total_characters = 0
    for upload in files:
        filename, text = extract_document_text(upload)
        total_characters += len(text)
        if total_characters > MAX_HISTORY_MESSAGE_CHARS:
            raise ValueError('The combined extracted document text must be 100,000 characters or fewer.')
        attachments.append((filename, text))
    return attachments


def append_document_context(user_message, attachments):
    if not attachments:
        return user_message

    document_context = '\n\n'.join(
        f'Attached document ({filename}):\n{text}'
        for filename, text in attachments
    )
    if user_message and user_message.strip():
        return f'{user_message.strip()}\n\n{document_context}'
    return f'Please review and summarize the attached documents:\n{document_context}'


def extract_office_text(archive, extension):
    if extension == '.docx':
        document = ElementTree.fromstring(archive.read('word/document.xml'))
        paragraphs = []
        for paragraph in document.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p'):
            value = ''.join(
                node.text or ''
                for node in paragraph.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t')
            )
            if value:
                paragraphs.append(value)
        return '\n'.join(paragraphs)

    if extension == '.pptx':
        slide_names = sorted(
            (name for name in archive.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml', name)),
            key=lambda name: int(re.search(r'(\d+)\.xml$', name).group(1))
        )
        return '\n'.join(
            ' '.join(
                node.text or ''
                for node in ElementTree.fromstring(archive.read(name)).iter(
                    '{http://schemas.openxmlformats.org/drawingml/2006/main}t'
                )
            )
            for name in slide_names
        )

    shared_strings = []
    if 'xl/sharedStrings.xml' in archive.namelist():
        strings_root = ElementTree.fromstring(archive.read('xl/sharedStrings.xml'))
        shared_strings = [
            ''.join(node.text or '' for node in item.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t'))
            for item in strings_root
        ]

    workbook_text = []
    sheet_names = sorted(
        (name for name in archive.namelist() if re.fullmatch(r'xl/worksheets/sheet\d+\.xml', name)),
        key=lambda name: int(re.search(r'(\d+)\.xml$', name).group(1))
    )
    for sheet_name in sheet_names:
        sheet_root = ElementTree.fromstring(archive.read(sheet_name))
        for row in sheet_root.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}row'):
            values = []
            for cell in row:
                if cell.tag != '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}c':
                    continue
                cell_type = cell.attrib.get('t')
                value_node = cell.find('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}v')
                if cell_type == 'inlineStr':
                    inline_text = cell.find('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}is')
                    if inline_text is None:
                        continue
                    value = ''.join(
                        node.text or ''
                        for node in inline_text.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t')
                    )
                elif value_node is None or value_node.text is None:
                    continue
                elif cell_type == 's':
                    try:
                        value = shared_strings[int(value_node.text)]
                    except (ValueError, IndexError):
                        continue
                else:
                    value = value_node.text
                values.append(value)
            if values:
                workbook_text.append('\t'.join(values))
    return '\n'.join(workbook_text)

@app.route("/command", methods=["POST"])
def command():
    try:
        print("===COMMAND REQUEST===")
        print("Content-Type:", request.content_type)
        print("Raw body:", request.get_data(as_text=True))

        data = request.get_json(silent=True)

        if data is None:
            raw_body = request.get_data(as_text=True)

            try:
                import json
                data = json.loads(raw_body)
            except Exception:
                data = None

        print("Parsed JSON:", data)

        if data is None:
            return jsonify({
                "success": False,
                "error": "Invalid JSON",
                "content_type": request.content_type,
                "raw_body": request.get_data(as_text=True)
            }), 400

        user_command = str(data.get("command", "")).strip()

        print("COMMAND:", repr(user_command))

        if not user_command:
            return jsonify({
                "success": False,
                "error": "No command provided"
            }), 400
        from tools.commands import handle_command

        result = handle_command(user_command, "en")

        print("COMMAND RESULT:", result)

        return jsonify({
            "success": True,
            "result": result
        })

    except Exception as error:
        app.logger.exception("Command excecution failed")

        return jsonify({
            "success": False,
            "error": str(error)
        }), 500

@app.route("/chat", methods=["POST"])
def chat():
    try:
        # Accept JSON or multipart/form-data
        user_message = None
        voice_input = False
        voice_transcript = None
        data = None
        audio_file = None
        audio_file_path = None
        audio_transcription = None
        audio_base64 = None
        document_files = []
        document_names = []
        conversation_id = 'default'
        requested_model = 'auto'
        client_history = None
        persist_history = True
        action = None
        save_memory_action = False
        memory_text = None

        if request.is_json:
            data = request.get_json(silent=True)
            if not isinstance(data, dict):
                app.logger.warning('Invalid JSON request body for /chat')
                return jsonify({'error': 'invalid_request', 'message': 'Invalid JSON body'}), 400
            action = data.get('action')
            user_message = data.get('message')
            voice_input = bool(data.get('voice_input'))
            voice_transcript = data.get('voice_transcript')
            device_time = data.get('device_time')
            device_timezone = data.get('device_timezone')
            save_memory_action = action == 'save_memory'
            memory_text = data.get('text')
            audio_base64 = data.get('audio_base64')
            conversation_id = str(data.get('conversation_id') or 'default').strip()
            requested_model = data.get('model', 'auto')
            client_history = data.get('history')
            persist_history = data.get('persist_history') is not False
        else:
            # form data (multipart)
            action = request.form.get('action')
            user_message = request.form.get('message')
            voice_input = str(request.form.get('voice_input', '')).lower() in ('1', 'true', 'yes')
            voice_transcript = request.form.get('voice_transcript')
            device_time = request.form.get('device_time')
            device_timezone = request.form.get('device_timezone')
            save_memory_action = action == 'save_memory'
            memory_text = request.form.get('text')
            conversation_id = str(request.form.get('conversation_id') or 'default').strip()
            requested_model = request.form.get('model', 'auto')
            client_history = request.form.get('history')
            persist_history = request.form.get('persist_history', 'true').strip().lower() not in ('false', '0', 'no')

        if user_message is not None and not isinstance(user_message, str):
            return jsonify({'error': 'invalid_request', 'message': 'Message must be a string.'}), 400
        if voice_transcript is not None and not isinstance(voice_transcript, str):
            return jsonify({'error': 'invalid_request', 'message': 'Voice transcript must be a string.'}), 400
        client_history = sanitize_conversation_history(client_history)

        if user_message is not None and not isinstance(user_message, str):
            return jsonify({'error': 'invalid_request', 'message': 'Message must be a string.'}), 400
        if voice_transcript is not None and not isinstance(voice_transcript, str):
            return jsonify({'error': 'invalid_request', 'message': 'Voice transcript must be a string.'}), 400
        if len(conversation_id) > 128:
            return jsonify({'error': 'invalid_request', 'message': 'Conversation ID is too long.'}), 400

        audio_file = request.files.get('audio') if request.files else None
        document_files = request.files.getlist('document') if request.files else []
        audio_present = bool(voice_input or audio_file or audio_base64)

        if not user_message and voice_input and voice_transcript:
            user_message = voice_transcript
        elif not user_message and audio_present:
            if voice_transcript:
                user_message = voice_transcript
            else:
                user_message = '[Audio message received]'

        def transcribe_audio_file(file_path):
            if not sr:
                app.logger.warning('Speech transcription is unavailable because required packages are missing')
                return None

            converted_path = None
            try:
                ext = Path(file_path).suffix.lower()
                audio_path = file_path
                if ext not in ('.wav', '.flac'):
                    if not FFMPEG_EXE:
                        app.logger.warning('FFmpeg is not available for audio conversion')
                        return None
                    converted_fd, converted_path = tempfile.mkstemp(suffix='.wav')
                    os.close(converted_fd)
                    subprocess.run(
                        [
                            FFMPEG_EXE,
                            '-nostdin',
                            '-y',
                            '-i',
                            file_path,
                            '-vn',
                            '-acodec',
                            'pcm_s16le',
                            '-f',
                            'wav',
                            converted_path
                        ],
                        check=True,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.PIPE,
                        text=True
                    )
                    audio_path = converted_path
                recognizer = sr.Recognizer()
                with sr.AudioFile(audio_path) as source:
                    audio_data = recognizer.record(source)
                transcription = recognizer.recognize_google(audio_data)
                app.logger.info('Transcribed audio file %s; transcript length=%s', file_path, len(transcription))
                return transcription
            except Exception as exc:
                app.logger.warning('Audio transcription failed: %s', exc)
                return None
            finally:
                if converted_path and os.path.exists(converted_path):
                    try:
                        os.remove(converted_path)
                    except OSError as exc:
                        app.logger.warning('Failed to remove converted audio file %s: %s', converted_path, exc)

        if audio_base64 and not audio_file:
            try:
                audio_data = audio_base64.split(',', 1)[-1] if ',' in audio_base64 else audio_base64
                audio_bytes = base64.b64decode(audio_data)
                tmp_fd, tmp_path = tempfile.mkstemp(suffix='.webm')
                os.close(tmp_fd)
                with open(tmp_path, 'wb') as f:
                    f.write(audio_bytes)
                audio_file_path = tmp_path
                app.logger.info('Decoded audio_base64 payload; saved temp file %s size=%d', tmp_path, len(audio_bytes))
            except Exception as e:
                app.logger.warning('Failed to decode audio_base64: %s', e)

        if audio_file and not audio_file_path:
            try:
                filename = getattr(audio_file, 'filename', '') or ''
                suffix = Path(filename).suffix or '.webm'
                tmp_fd, tmp_path = tempfile.mkstemp(suffix=suffix)
                os.close(tmp_fd)
                audio_file.save(tmp_path)
                audio_file_path = tmp_path
                app.logger.info('Saved uploaded audio file to %s', tmp_path)
            except Exception as exc:
                app.logger.warning('Failed to save uploaded audio file: %s', exc)

        if audio_file_path:
            audio_transcription = transcribe_audio_file(audio_file_path)
            if audio_transcription:
                voice_transcript = audio_transcription
                if not user_message:
                    user_message = voice_transcript

        if audio_file_path and os.path.exists(audio_file_path):
            try:
                os.remove(audio_file_path)
            except Exception:
                pass

        if document_files:
            try:
                attachments = extract_document_attachments(document_files)
            except (ValueError, OSError, BadZipFile) as exc:
                return jsonify({'error': 'invalid_document', 'message': str(exc)}), 400
            document_names = [filename for filename, _ in attachments]
            user_message = append_document_context(user_message, attachments)

        if not device_time:
            device_time = None
        if not device_timezone:
            device_timezone = 'UTC'

        if not user_message:
            user_message = ""

        if save_memory_action or action == 'delete_memory':
            entry_content = memory_text or ''
            if action == 'delete_memory':
                deleted_count = delete_memory_entries(entry_content)
                return jsonify({'deleted': deleted_count})

            entry = {
                'role': 'memory',
                'content': entry_content or 'Memory saved on demand',
                'timestamp': device_time or ''
            }
            success = save_memory_entry(entry)
            return jsonify({'saved': success})

        audio_present = bool(voice_input or audio_file or audio_base64)

        model = choose_model(user_message, requested_model)
    except ValueError as e:
        return jsonify({'error': 'invalid_request', 'message': str(e)}), 400
    except Exception as e:
        app.logger.exception('Unhandled exception in /chat')
        return jsonify({'error': 'internal_server_error', 'message': str(e)}), 500

    # Build conversation
    messages = [
        {
            "role": "system",
            "content": SYSTEM_PROMPT
        }
    ]

    # Add a trimmed conversation history for speed
    active_history = get_conversation_history(conversation_id)
    if client_history is not None:
        active_history[:] = client_history
    if active_history:
        trimmed_history = active_history[-MAX_CHAT_HISTORY_ENTRIES:]
        messages.extend(trimmed_history)

    if audio_file_path:
        if audio_transcription:
            messages.append({
                "role": "system",
                "content": (
                    "The user uploaded an audio file, and it has been transcribed. "
                    f"Use this transcription to understand their spoken message: {audio_transcription}"
                )
            })
        else:
            messages.append({
                "role": "system",
                "content": (
                    "The user uploaded an audio file, but transcription failed or was unavailable. "
                    "Use any available voice metadata to interpret the user's intent."
                )
            })

    # Add latest user message
    messages.append(
        {
            "role": "user",
            "content": user_message
        }
    )

    # Ask AMEERA with internet search fallback for uncertain answers
    assistant_reply = ask_ameera(model, messages)

    # Save conversation, but keep the stored history trimmed for speed
    active_history.extend([
        {
            "role": "user",
            "content": user_message
        },
        {
            "role": "assistant",
            "content": assistant_reply
        }
    ])
    if len(active_history) > MAX_CHAT_HISTORY_ENTRIES * 2:
        del active_history[:-MAX_CHAT_HISTORY_ENTRIES * 2]
    if persist_history:
        save_conversation_context(conversation_id, active_history)

    # Try to generate TTS audio for the reply only when the user sent voice/audio input.
    audio_data_url = None
    if audio_present:
        try:
            audio_bytes = synthesize_piper_wav(assistant_reply, language='en')
            if audio_bytes:
                b64 = base64.b64encode(audio_bytes).decode('ascii')
                audio_data_url = f'data:audio/wav;base64,{b64}'
        except Exception:
            app.logger.exception('Piper TTS generation failed')

    resp = {"reply": assistant_reply, "model": model, "conversation_id": conversation_id}
    if document_names:
        resp["documents"] = document_names
        if len(document_names) == 1:
            resp["document"] = document_names[0]
    if audio_data_url:
        resp["audio"] = audio_data_url

    debug_info = {
        "audio_present": audio_present,
        "audio_file_path": audio_file_path,
        "audio_transcription": audio_transcription,
        "voice_transcript": voice_transcript,
    }
    # Only expose debug info when audio was present or transcription was attempted.
    if audio_present or audio_file_path or audio_transcription or voice_transcript:
        resp["debug"] = debug_info

    app.logger.info(
        'Responding with audio: %s, audio_file_path=%s, transcription=%s, voice_transcript=%s',
        bool(audio_data_url),
        audio_file_path,
        audio_transcription,
        bool(voice_transcript)
    )
    return jsonify(resp)


@app.route('/models', methods=['GET'])
def models():
    return jsonify({
        'models': [
            {'id': DEFAULT_MODEL, 'name': 'Llama 3.2 · 1B (Offline)'}
        ]
    })


@app.route('/settings/prompt', methods=['GET', 'PUT'])
def system_prompt_settings():
    global SYSTEM_PROMPT

    if not _is_local_settings_request():
        return jsonify({'error': 'forbidden', 'message': 'Settings are available only from this computer.'}), 403

    if request.method == 'GET':
        return jsonify({'prompt': SYSTEM_PROMPT})

    data = request.get_json(silent=True)
    prompt = data.get('prompt') if isinstance(data, dict) else None
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 20000:
        return jsonify({
            'error': 'invalid_prompt',
            'message': 'The prompt must contain 1 to 20,000 characters.'
        }), 400

    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode='w',
            encoding='utf-8',
            dir=SYSTEM_PROMPT_FILE.parent,
            prefix='.system_prompt-',
            suffix='.tmp',
            delete=False
        ) as temporary_file:
            temporary_file.write(prompt)
            temporary_path = Path(temporary_file.name)
        os.replace(temporary_path, SYSTEM_PROMPT_FILE)
    except OSError as exc:
        if temporary_path:
            try:
                temporary_path.unlink(missing_ok=True)
            except OSError as cleanup_error:
                app.logger.warning('Could not remove temporary prompt file: %s', cleanup_error)
        app.logger.exception('Could not save the system prompt: %s', exc)
        return jsonify({'error': 'prompt_save_failed', 'message': 'Could not save the prompt.'}), 500

    SYSTEM_PROMPT = prompt
    return jsonify({'saved': True})


@app.route('/settings/files', methods=['GET'])
def list_project_files():
    if not _is_local_settings_request():
        return jsonify({'error': 'forbidden', 'message': 'Project files are available only from this computer.'}), 403

    files = []
    excluded_directories = {'.git', '__pycache__', 'node_modules', '.venv', 'venv', 'venv-1'}
    for root_name in PROJECT_FILE_ROOTS:
        root_path = BASE_DIR / root_name
        if not root_path.is_dir():
            continue
        for current_directory, directories, filenames in os.walk(root_path, followlinks=False):
            current_path = Path(current_directory)
            directories[:] = [
                name for name in directories
                if name not in excluded_directories
                and not name.startswith('.')
                and not (current_path / name).is_symlink()
            ]
            for filename in filenames:
                file_path = current_path / filename
                if _is_listable_project_file(file_path, root_path):
                    files.append(file_path.relative_to(BASE_DIR).as_posix())

    files.sort()
    return jsonify({'files': files[:500], 'truncated': len(files) > 500})


@app.route('/settings/files/content', methods=['GET'])
def read_project_file():
    if not _is_local_settings_request():
        return jsonify({'error': 'forbidden', 'message': 'Project files are available only from this computer.'}), 403

    try:
        file_path = _resolve_project_file(request.args.get('path', ''))
    except ValueError as exc:
        return jsonify({'error': 'invalid_path', 'message': str(exc)}), 400
    except FileNotFoundError:
        return jsonify({'error': 'not_found', 'message': 'That project file was not found.'}), 404
    except OSError as exc:
        app.logger.warning('Could not resolve requested project file: %s', exc)
        return jsonify({'error': 'file_unavailable', 'message': 'That project file is unavailable.'}), 404

    try:
        if file_path.stat().st_size > MAX_PROJECT_FILE_BYTES:
            return jsonify({'error': 'file_too_large', 'message': 'That file is too large to preview.'}), 413
        content = file_path.read_text(encoding='utf-8')
    except UnicodeDecodeError:
        return jsonify({'error': 'unsupported_file', 'message': 'That file is not UTF-8 text.'}), 415
    except OSError as exc:
        app.logger.warning('Could not read requested project file: %s', exc)
        return jsonify({'error': 'file_unavailable', 'message': 'That project file is unavailable.'}), 500

    return jsonify({'path': file_path.relative_to(BASE_DIR).as_posix(), 'content': content})


@app.route('/conversations', methods=['GET'])
def list_saved_conversations():
    if not _is_local_settings_request():
        return jsonify({'error': 'forbidden', 'message': 'Conversation history is available only from this device.'}), 403
    try:
        with _connect_chat_database() as connection:
            conversation_rows = connection.execute(
                'SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC'
            ).fetchall()
            message_rows = connection.execute(
                """
                SELECT conversation_id, role, content, timestamp, voice_only
                FROM conversation_messages
                ORDER BY conversation_id, position
                """
            ).fetchall()
    except sqlite3.Error:
        app.logger.exception('Could not load saved conversations')
        return jsonify({'error': 'database_error', 'message': 'Saved chat history could not be loaded.'}), 500

    conversations = {
        row['id']: {
            'id': row['id'],
            'title': row['title'],
            'createdAt': row['created_at'],
            'updatedAt': row['updated_at'],
            'messages': []
        }
        for row in conversation_rows
    }
    for row in message_rows:
        conversation = conversations.get(row['conversation_id'])
        if conversation is not None:
            conversation['messages'].append({
                'role': row['role'],
                'content': row['content'],
                'timestamp': row['timestamp'],
                'voiceOnly': bool(row['voice_only'])
            })
    return jsonify({'conversations': list(conversations.values())})


@app.route('/conversations/<conversation_id>', methods=['PUT'])
def save_conversation(conversation_id):
    if not _is_local_settings_request():
        return jsonify({'error': 'forbidden', 'message': 'Conversation history can only be saved from this device.'}), 403
    if not conversation_id or len(conversation_id) > 128:
        return jsonify({'error': 'invalid_request', 'message': 'A valid conversation ID is required.'}), 400

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({'error': 'invalid_request', 'message': 'A conversation object is required.'}), 400
    title = data.get('title', 'New chat')
    if not isinstance(title, str) or len(title.strip()) > 80:
        return jsonify({'error': 'invalid_request', 'message': 'Conversation titles must be 80 characters or fewer.'}), 400
    created_at = data.get('createdAt')
    updated_at = data.get('updatedAt')
    if (
        (created_at is not None and (not isinstance(created_at, str) or len(created_at) > 80))
        or (updated_at is not None and (not isinstance(updated_at, str) or len(updated_at) > 80))
    ):
        return jsonify({'error': 'invalid_request', 'message': 'Conversation timestamps must be short text values.'}), 400
    try:
        messages = _normalize_saved_messages(data.get('messages'))
    except ValueError as exc:
        return jsonify({'error': 'invalid_request', 'message': str(exc)}), 400

    try:
        save_conversation_record(
            conversation_id,
            title.strip() or 'New chat',
            created_at,
            updated_at,
            messages
        )
    except sqlite3.Error:
        app.logger.exception('Could not save conversation %s', conversation_id)
        return jsonify({'error': 'database_error', 'message': 'This conversation could not be saved to SQL memory.'}), 500

    conversation_histories[conversation_id] = [
        {'role': message['role'], 'content': message['content']}
        for message in messages[-MAX_CHAT_HISTORY_ENTRIES * 2:]
    ]
    return jsonify({'saved': True, 'conversation_id': conversation_id})


@app.route('/conversations/<conversation_id>', methods=['DELETE'])
def delete_conversation(conversation_id):
    if not _is_local_settings_request():
        return jsonify({'error': 'forbidden', 'message': 'Conversation history can only be deleted from this device.'}), 403
    if not conversation_id or len(conversation_id) > 128:
        return jsonify({'error': 'invalid_request', 'message': 'A valid conversation ID is required.'}), 400
    history = conversation_histories.pop(conversation_id, None)
    if history is not None:
        history.clear()
    if conversation_id == 'default':
        chat_history.clear()
        conversation_histories['default'] = chat_history
    try:
        with _connect_chat_database() as connection:
            connection.execute('DELETE FROM conversations WHERE id = ?', (conversation_id,))
            connection.execute('DELETE FROM conversation_context WHERE conversation_id = ?', (conversation_id,))
    except sqlite3.Error:
        app.logger.exception('Could not delete conversation %s', conversation_id)
        return jsonify({'error': 'database_error', 'message': 'This conversation could not be deleted from SQL memory.'}), 500
    return jsonify({'deleted': True})


@app.route('/chat/regenerate', methods=['POST'])
def regenerate_chat():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({'error': 'invalid_request', 'message': 'Invalid JSON body.'}), 400

    conversation_id = str(data.get('conversation_id') or '').strip()
    if not conversation_id or len(conversation_id) > 128:
        return jsonify({'error': 'invalid_request', 'message': 'A valid conversation ID is required.'}), 400

    try:
        client_history = sanitize_conversation_history(data.get('history'))
    except ValueError as exc:
        return jsonify({'error': 'invalid_request', 'message': str(exc)}), 400
    history = get_conversation_history(conversation_id)
    if client_history is not None:
        history[:] = client_history
    if not history or history[-1].get('role') != 'assistant':
        return jsonify({'error': 'cannot_regenerate', 'message': 'There is no recent assistant reply to regenerate.'}), 409

    context = history[:-1]
    last_user_message = next(
        (message.get('content', '') for message in reversed(context) if message.get('role') == 'user'),
        ''
    )
    if not last_user_message:
        return jsonify({'error': 'cannot_regenerate', 'message': 'The previous user message is unavailable.'}), 409

    try:
        model = choose_model(last_user_message, data.get('model', 'auto'))
        messages = [{'role': 'system', 'content': SYSTEM_PROMPT}]
        messages.extend(context[-MAX_CHAT_HISTORY_ENTRIES:])
        assistant_reply = ask_ameera(model, messages)
    except ValueError as exc:
        return jsonify({'error': 'invalid_request', 'message': str(exc)}), 400
    except Exception as exc:
        app.logger.exception('Failed to regenerate assistant reply')
        return jsonify({'error': 'generation_failed', 'message': str(exc)}), 502

    history[:] = context
    history.append({'role': 'assistant', 'content': assistant_reply})
    if len(history) > MAX_CHAT_HISTORY_ENTRIES * 2:
        del history[:-MAX_CHAT_HISTORY_ENTRIES * 2]
    save_conversation_context(conversation_id, history)
    return jsonify({'reply': assistant_reply, 'model': model, 'conversation_id': conversation_id})


@app.route('/chat/stream', methods=['POST'])
def chat_stream():
    # Stream text events and optional Piper audio chunks for voice requests.
    user_message = None
    voice_input = False
    conversation_id = 'default'
    requested_model = 'auto'
    document_files = []
    document_names = []
    client_history = None
    persist_history = True
    if request.is_json:
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({'error': 'invalid_request', 'message': 'Invalid JSON body.'}), 400
        user_message = data.get('message')
        voice_input = bool(data.get('voice_input'))
        voice_transcript = data.get('voice_transcript')
        conversation_id = str(data.get('conversation_id') or 'default').strip()
        requested_model = data.get('model', 'auto')
        client_history = data.get('history')
        persist_history = data.get('persist_history') is not False
    else:
        user_message = request.form.get('message')
        voice_input = str(request.form.get('voice_input', '')).lower() in ('1', 'true', 'yes')
        voice_transcript = request.form.get('voice_transcript')
        conversation_id = str(request.form.get('conversation_id') or 'default').strip()
        requested_model = request.form.get('model', 'auto')
        client_history = request.form.get('history')
        persist_history = request.form.get('persist_history', 'true').strip().lower() not in ('false', '0', 'no')
        document_files = request.files.getlist('document')

    if len(conversation_id) > 128:
        return jsonify({'error': 'invalid_request', 'message': 'Conversation ID is too long.'}), 400
    if user_message is not None and not isinstance(user_message, str):
        return jsonify({'error': 'invalid_request', 'message': 'Message must be a string.'}), 400
    try:
        client_history = sanitize_conversation_history(client_history)
    except ValueError as exc:
        return jsonify({'error': 'invalid_request', 'message': str(exc)}), 400

    if document_files:
        try:
            attachments = extract_document_attachments(document_files)
        except (ValueError, OSError, BadZipFile) as exc:
            return jsonify({'error': 'invalid_document', 'message': str(exc)}), 400
        document_names = [filename for filename, _ in attachments]
        user_message = append_document_context(user_message, attachments)

    if not user_message and voice_input and voice_transcript:
        user_message = voice_transcript

    if not user_message:
        user_message = ''

    try:
        model = choose_model(user_message, requested_model)
    except ValueError as exc:
        return jsonify({'error': 'invalid_request', 'message': str(exc)}), 400

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]

    active_history = get_conversation_history(conversation_id)
    if client_history is not None:
        active_history[:] = client_history
    if active_history:
        trimmed_history = active_history[-MAX_CHAT_HISTORY_ENTRIES:]
        messages.extend(trimmed_history)

    messages.append({"role": "user", "content": user_message})

    def generate():
        reply_parts = []
        tts_buffer = ''
        tts_failed = False

        def send_event(event_type, **payload):
            event = {'type': event_type, **payload}
            return f'data: {json.dumps(event, ensure_ascii=False)}\n\n'

        def speech_events(segment):
            nonlocal tts_failed
            if tts_failed or not segment:
                return
            try:
                audio_bytes = synthesize_piper_wav(segment, language='en')
            except Exception:
                tts_failed = True
                app.logger.exception('Piper streaming TTS failed')
                yield send_event('audio_error', message='Piper could not synthesize the response.')
                return
            if audio_bytes:
                audio_data = base64.b64encode(audio_bytes).decode('ascii')
                yield send_event('audio', audio=f'data:audio/wav;base64,{audio_data}')

        try:
            for event_type, text in stream_ameera(model, messages):
                if event_type == 'replace':
                    reply_parts.clear()
                    tts_buffer = ''
                    tts_failed = False
                    yield send_event('replace')
                elif event_type == 'token':
                    reply_parts.append(text)
                    yield send_event('token', text=text)
                    if voice_input and not tts_failed:
                        tts_buffer += text
                        speech_chunks, tts_buffer = _extract_tts_chunks(tts_buffer)
                        for speech_chunk in speech_chunks:
                            yield from speech_events(speech_chunk)

            if voice_input and not tts_failed:
                speech_chunks, tts_buffer = _extract_tts_chunks(tts_buffer, final=True)
                for speech_chunk in speech_chunks:
                    yield from speech_events(speech_chunk)

            assistant_reply = ''.join(reply_parts).strip()
            active_history.extend([
                {'role': 'user', 'content': user_message},
                {'role': 'assistant', 'content': assistant_reply}
            ])
            if len(active_history) > MAX_CHAT_HISTORY_ENTRIES * 2:
                del active_history[:-MAX_CHAT_HISTORY_ENTRIES * 2]
            if persist_history:
                save_conversation_context(conversation_id, active_history)
            yield send_event('done')
        except Exception:
            app.logger.exception('Streaming chat response failed')
            yield send_event('error', message='The response could not be completed.')

    response_headers = {'X-AMEERA-Model': model, 'X-AMEERA-Conversation': conversation_id}
    response_headers.update({
        'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no'
    })
    if len(document_names) == 1:
        response_headers['X-AMEERA-Document'] = document_names[0]
    elif document_names:
        response_headers['X-AMEERA-Documents'] = str(len(document_names))
    return Response(
        stream_with_context(generate()),
        content_type='text/event-stream; charset=utf-8',
        headers=response_headers
    )


# Log registered routes for debugging (before starting the server)
try:
    app.logger.info('Registered routes: %s', list(app.url_map.iter_rules()))
except Exception:
    pass

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000)
