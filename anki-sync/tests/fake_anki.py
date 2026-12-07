# 假的 AnkiConnect：在内存里存笔记、牌组、图片，接口和真的 AnkiConnect 一样（只做同步用到的那些动作）
# 测试里用：fa = FakeAnki(); fa.start() → 地址是 fa.url；fa.notes 是 {笔记编号: {...}}，测试可以直接改
import base64
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer


class FakeAnki:
    def __init__(self):
        self.notes = {}      # 编号 → {'deck', 'model', 'fields': {名字: 值}, 'mod'}
        self.media = {}      # 文件名 → 字节
        self.decks = set()
        self.models = {'问答题': ['正面', '背面'], 'Basic': ['Front', 'Back'], 'Enhanced Cloze 2.1 v2': ['Content', 'Back Extra', 'Note']}
        self.next_id = 1800000000000
        self.calls = []

    def add(self, deck, q, a, model='问答题', nid=None, mod=None):
        nid = nid or self.new_id()
        f = self.models[model]
        fields = {k: '' for k in f}
        fields[f[0]], fields[f[1]] = q, a
        self.notes[nid] = {'deck': deck, 'model': model, 'fields': fields, 'mod': mod or int(time.time())}
        self.decks.add(deck)
        return nid

    def new_id(self):
        self.next_id += 7
        return self.next_id

    def edit(self, nid, q=None, a=None, mod=None):
        n = self.notes[nid]
        names = self.models[n['model']]
        if q is not None:
            n['fields'][names[0]] = q
        if a is not None:
            n['fields'][names[1]] = a
        n['mod'] = mod or int(time.time())

    def handle(self, action, p):
        self.calls.append(action)
        if action == 'version':
            return 6
        if action == 'findNotes':
            decks = re.findall(r'"deck:((?:[^"\\]|\\.)*)"', p['query'])
            decks = [d.replace('\\"', '"') for d in decks]
            return sorted(i for i, n in self.notes.items() if any(n['deck'] == d or n['deck'].startswith(d + '::') for d in decks))
        if action == 'notesInfo':
            out = []
            for i in p['notes']:
                n = self.notes.get(i)
                if not n:
                    out.append({})
                    continue
                names = self.models[n['model']]
                out.append({'noteId': i, 'modelName': n['model'], 'tags': [], 'mod': n['mod'], 'cards': [i + 1],
                            'fields': {k: {'value': n['fields'][k], 'order': names.index(k)} for k in names}})
            return out
        if action == 'cardsInfo':
            return [{'cardId': c, 'note': c - 1, 'deckName': self.notes[c - 1]['deck']} for c in p['cards'] if c - 1 in self.notes]
        if action == 'deckNames':
            # 和真的 Anki 一样：有子牌组时父牌组也在列表里（哪怕父牌组自己没卡片）
            all_decks = set()
            for d in self.decks:
                parts = d.split('::')
                for j in range(1, len(parts) + 1):
                    all_decks.add('::'.join(parts[:j]))
            return sorted(all_decks)
        if action == 'modelNames':
            return list(self.models)
        if action == 'modelFieldNames':
            return self.models[p['modelName']]
        if action == 'createDeck':
            self.decks.add(p['deck'])
            return 1
        if action == 'addNote':
            n = p['note']
            names = self.models[n['modelName']]
            return self.add(n['deckName'], n['fields'][names[0]], n['fields'][names[1]], n['modelName'])
        if action == 'updateNoteFields':
            n = self.notes[p['note']['id']]
            n['fields'].update(p['note']['fields'])
            n['mod'] = int(time.time())
            return None
        if action == 'deleteNotes':
            for i in p['notes']:
                self.notes.pop(i, None)
            return None
        if action == 'getMediaFilesNames':
            return [k for k in self.media if k == p['pattern']]
        if action == 'storeMediaFile':
            with open(p['path'], 'rb') as f:
                self.media[p['filename']] = f.read()
            return p['filename']
        if action == 'retrieveMediaFile':
            d = self.media.get(p['filename'])
            return base64.b64encode(d).decode() if d is not None else False
        raise ValueError('unsupported action ' + action)

    def start(self, port=0):
        fa = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                try:
                    res = {'result': fa.handle(body['action'], body.get('params', {})), 'error': None}
                except Exception as e:
                    res = {'result': None, 'error': repr(e)}
                data = json.dumps(res).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *a):
                pass

        self.server = HTTPServer(('127.0.0.1', port), H)
        self.url = 'http://127.0.0.1:%d' % self.server.server_port
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def stop(self):
        self.server.shutdown()
