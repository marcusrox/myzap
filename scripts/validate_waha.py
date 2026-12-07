"""Bounded GET-only validation. Outputs metadata, never message text or secrets."""
import json
import sys
import subprocess
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlparse

ROOT = Path(__file__).resolve().parents[1]
env = {}
for line in (ROOT / '.env').read_text(encoding='utf-8-sig').splitlines():
    if line.strip() and not line.lstrip().startswith('#') and '=' in line:
        k, v = line.split('=', 1)
        env[k.strip()] = v.strip().strip('\"\'')
BASE = 'https://waha.idevs.com.br'
SESSION = '71-9663-1800'
if env.get('WAHA_BASE_URL', '').rstrip('/') != BASE or env.get('WAHA_SESSION') != SESSION:
    sys.exit('Configuracao difere do servidor ou sessao autorizados.')
if not env.get('WAHA_API_KEY') or env.get('WAHA_READ_ONLY', '').lower() != 'true':
    sys.exit('Chave ausente ou modo somente leitura desativado.')

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

opener = build_opener(NoRedirect())
def get(path):
    allowed = ('/api/server/version', '/api/version', '/api/sessions/' + SESSION,
               '/api/' + SESSION + '/chats', '/api/' + SESSION + '/groups')
    if not any(path.split('?')[0] == p or path.split('?')[0].startswith(p + '/') for p in allowed):
        raise ValueError('Endpoint fora do escopo de leitura.')
    try:
        req = Request(BASE + path, headers={'X-Api-Key': env['WAHA_API_KEY'], 'Accept': 'application/json',
            'User-Agent': 'Mozilla/5.0 MyZap-ReadOnly-Diagnostic/1.0'}, method='GET')
        with opener.open(req, timeout=25) as res:
            return res.status, json.load(res)
    except HTTPError as exc:
        return exc.code, None
    except (URLError, TimeoutError, ValueError):
        return 'network_or_format_error', None

def emit(label, value):
    print(json.dumps({label: value}, ensure_ascii=True), flush=True)

def probe_audio(message):
    media = message.get('media') or {}
    url = media.get('url')
    if not url:
        emit('audioDownload', {'result': 'no_url'})
        return
    parsed = urlparse(url)
    if (parsed.scheme, parsed.netloc) != ('https', 'waha.idevs.com.br') or not parsed.path.startswith('/api/files/'):
        emit('audioDownload', {'result': 'skipped_nonlocal_media_url'})
        return
    try:
        request = Request(url, headers={'X-Api-Key': env['WAHA_API_KEY'],
            'User-Agent': 'Mozilla/5.0 MyZap-ReadOnly-Diagnostic/1.0'}, method='GET')
        with opener.open(request, timeout=25) as response:
            data = response.read(8 * 1024 * 1024 + 1)
            http = response.status
        if len(data) > 8 * 1024 * 1024:
            emit('audioDownload', {'result': 'exceeds_8MiB_limit'})
            return
        probe = subprocess.run(['ffprobe', '-v', 'error', '-show_entries',
            'stream=codec_name,codec_type,sample_rate,channels', '-of', 'json', '-i', 'pipe:0'],
            input=data, capture_output=True, timeout=15)
        decoded = subprocess.run(['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-f', 'null', '-'],
            input=data, capture_output=True, timeout=20)
        emit('audioDownload', {'http': http, 'bytes': len(data),
            'streams': json.loads(probe.stdout).get('streams') if probe.returncode == 0 else [],
            'decodePassed': decoded.returncode == 0})
    except (HTTPError, URLError, TimeoutError, subprocess.SubprocessError, OSError, ValueError):
        emit('audioDownload', {'result': 'download_or_decode_failed'})

prefix = '/api/' + SESSION
status, version = get('/api/server/version')
emit('version', {'http': status, **({k: version.get(k) for k in ('version', 'engine', 'tier')} if isinstance(version, dict) else {})})
status, session = get('/api/sessions/' + SESSION)
config_before = session.get('config') if isinstance(session, dict) else None
emit('session', {'http': status, 'status': session.get('status') if session else None,
    'webhookCount': len((config_before or {}).get('webhooks') or []),
    'configKeys': sorted(config_before.keys()) if isinstance(config_before, dict) else []})
status, chats = get(prefix + '/chats?limit=50&offset=0')
emit('chats', {'http': status, 'count': len(chats) if isinstance(chats, list) else None,
    'itemKeys': sorted(chats[0].keys()) if isinstance(chats, list) and chats else [],
    'groupsInSample': sum(str(c.get('id', '')).endswith('@g.us') for c in chats) if isinstance(chats, list) else None})

if '--deep-audio' in sys.argv:
    status, messages = get(prefix + '/chats/all/messages?limit=200&offset=0&downloadMedia=false')
    rows = messages if isinstance(messages, list) else []
    audio = [m for m in rows if not m.get('fromMe') and
        str((m.get('media') or {}).get('mimetype', '')).startswith('audio/')]
    emit('audioSearch', {'http': status, 'sampledMessages': len(rows), 'receivedAudioCount': len(audio),
        'mimeTypes': sorted(set(str((m.get('media') or {}).get('mimetype')) for m in rows if m.get('hasMedia')))})
    if audio:
        m = max(audio, key=lambda item: item.get('timestamp', 0))
        nearby_texts = [item for item in rows if not item.get('fromMe') and
            item.get('from') == m.get('from') and not item.get('hasMedia') and
            isinstance(item.get('body'), str) and item['body'].strip() and
            abs(item.get('timestamp', 0) - m.get('timestamp', 0)) <= 600]
        emit('controlledSample', {'receivedAudio': True,
            'receivedTextFromSameChatWithin10Minutes': len(nearby_texts),
            'audioMimeType': (m.get('media') or {}).get('mimetype')})
        status, full = get(prefix + '/chats/all/messages/' + quote(m['id'], safe='') + '?downloadMedia=true')
        emit('audioMessage', {'http': status})
        if status == 200 and isinstance(full, dict):
            probe_audio(full)
    status, after = get('/api/sessions/' + SESSION)
    emit('after', {'http': status, 'status': after.get('status') if after else None,
        'configUnchanged': after.get('config') == config_before if after else None})

if '--messages' in sys.argv and isinstance(chats, list):
    audio_probed = False
    for index, chat in enumerate(chats[:20]):
        cid = chat.get('id')
        if not cid:
            continue
        status, messages = get(prefix + '/chats/' + quote(cid, safe='') + '/messages?limit=30&offset=0&downloadMedia=false')
        rows = messages if isinstance(messages, list) else []
        if '--audio' in sys.argv:
            media_rows = [m for m in rows if m.get('hasMedia')]
            if media_rows:
                emit('mediaSample', {'chatIndex': index, 'media': [
                    {'mimetype': (m.get('media') or {}).get('mimetype'), 'received': not m.get('fromMe'),
                     'hasUrl': bool((m.get('media') or {}).get('url')),
                     'messageTypeKeys': sorted((m.get('_data', {}).get('Message') or {}).keys())}
                    for m in media_rows]})
            for m in media_rows:
                if not audio_probed and not m.get('fromMe') and str((m.get('media') or {}).get('mimetype', '')).startswith('audio/'):
                    status, full = get(prefix + '/chats/' + quote(cid, safe='') + '/messages/' + quote(m['id'], safe='') + '?downloadMedia=true')
                    emit('audioMessage', {'http': status})
                    if status == 200 and isinstance(full, dict):
                        probe_audio(full)
                    audio_probed = True
        emit('messages', {'chatIndex': index, 'group': cid.endswith('@g.us'), 'http': status, 'count': len(rows),
            'received': sum(not m.get('fromMe', False) for m in rows),
            'withMedia': sum(bool(m.get('hasMedia')) for m in rows),
            'itemKeys': sorted(rows[0].keys()) if rows else [],
            'mediaKeys': sorted(next((m['media'].keys() for m in rows if isinstance(m.get('media'), dict)), [])),
            'rawKeys': sorted(rows[0].get('_data', {}).keys()) if rows and isinstance(rows[0].get('_data'), dict) else [],
            'types': sorted(set(str(m.get('_data', {}).get('type', m.get('type', 'unknown'))) for m in rows))})
    status, overview = get(prefix + '/chats/overview?limit=20&offset=0')
    emit('overview', {'http': status, 'count': len(overview) if isinstance(overview, list) else None,
        'itemKeys': sorted(overview[0].keys()) if isinstance(overview, list) and overview else []})
    status, groups = get(prefix + '/groups?limit=20&offset=0')
    emit('groups', {'http': status, 'count': len(groups) if isinstance(groups, (dict, list)) else None,
        'resultType': type(groups).__name__})
    status, after = get('/api/sessions/' + SESSION)
    emit('after', {'http': status, 'status': after.get('status') if after else None,
        'configUnchanged': after.get('config') == config_before if after else None})
