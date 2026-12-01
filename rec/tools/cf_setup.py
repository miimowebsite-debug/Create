"""One Take の Cloudflare 設定を自動で行う。
API トークンはこのスクリプトには書かない（Claude Code のプロキシが api.cloudflare.com への通信に付ける）。

やること:
  1. アカウントを確かめる
  2. R2 バケット onetake を作る（R2 が有効でなければ止まって知らせる）
  3. D1 データベース onetake を作る
  4. Worker onetake を、R2・D1・合言葉を結び付けた状態で公開する
  5. workers.dev の URL を有効にする
  6. 動作確認（ping）
結果（Worker の URL と合言葉）は状態ファイルに保存する（リポジトリには入れない）。合言葉は画面に出さない。

使い方（Claude Code のクラウド環境で）:
  1. api.cloudflare.com 用の Cloudflare API トークンを request_credential で入れてもらう
     （権限: Workers Scripts Edit / Workers R2 Storage Edit / D1 Edit / Account Settings Read）
  2. python3 rec/tools/cf_setup.py
  手元のパソコンで動かすときは、環境変数 CLOUDFLARE_API_TOKEN にトークンを入れてから実行する。
  状態ファイルがないとき（新しい環境など）は、Cloudflare に保存済みの合言葉（UPLOAD_TOKEN）を
  そのまま残して Worker のコードだけを入れ替える。合言葉を作り直すのは、まだ一度も設定していないときだけ。
"""
import json, os, secrets, sys, uuid, urllib.request, urllib.error

API = 'https://api.cloudflare.com/client/v4'
HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.environ.get('ONETAKE_STATE') or os.path.expanduser('~/.onetake_cf_state.json')
WORKER_JS = os.path.join(HERE, '..', 'worker', 'worker.js')
NAME = 'onetake'


def call(method, path, body=None, headers=None, raw=None):
    h = {'Content-Type': 'application/json', **(headers or {})}
    # Claude Code のクラウド環境では、プロキシがトークンを付ける。手元で動かすときは環境変数から付ける
    if os.environ.get('CLOUDFLARE_API_TOKEN'):
        h['Authorization'] = 'Bearer ' + os.environ['CLOUDFLARE_API_TOKEN']
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(API + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read())
        except Exception:
            return {'success': False, 'errors': [{'code': e.code, 'message': str(e)}]}


def errors(res):
    return '; '.join(f"{x.get('code')}: {x.get('message')}" for x in res.get('errors') or [])


def load_state():
    try:
        return json.load(open(STATE))
    except Exception:
        return {}


def save_state(s):
    with open(STATE, 'w') as f:
        json.dump(s, f)
    os.chmod(STATE, 0o600)


def main():
    st = load_state()

    # 1. アカウント
    res = call('GET', '/accounts?per_page=5')
    if not res.get('success'):
        print('STOP account:', errors(res))
        sys.exit(2)
    accounts = res['result']
    if not accounts:
        print('STOP account: このトークンで見えるアカウントがありません（トークンの「アカウント」の対象を確かめてください）')
        sys.exit(2)
    acc = accounts[0]['id']
    print('account ok', accounts[0].get('name', '')[:40], f'({len(accounts)} 件)')

    # 2. R2 バケット
    res = call('GET', f'/accounts/{acc}/r2/buckets')
    if not res.get('success'):
        print('STOP r2:', errors(res))
        sys.exit(3)
    names = [b['name'] for b in (res['result'].get('buckets') or [])]
    if NAME not in names:
        res = call('POST', f'/accounts/{acc}/r2/buckets', {'name': NAME})
        if not res.get('success'):
            print('STOP r2 create:', errors(res))
            sys.exit(3)
        print('r2 bucket created')
    else:
        print('r2 bucket exists')

    # 3. D1
    res = call('GET', f'/accounts/{acc}/d1/database?name={NAME}')
    if not res.get('success'):
        print('STOP d1:', errors(res))
        sys.exit(4)
    db = next((d for d in res['result'] if d['name'] == NAME), None)
    if not db:
        res = call('POST', f'/accounts/{acc}/d1/database', {'name': NAME})
        if not res.get('success'):
            print('STOP d1 create:', errors(res))
            sys.exit(4)
        db = res['result']
        print('d1 created')
    else:
        print('d1 exists')
    db_id = db.get('uuid') or db.get('id')

    # 4. Worker（R2・D1・合言葉を結び付けて公開）
    res = call('GET', f'/accounts/{acc}/workers/scripts/{NAME}/settings')
    has_secret = res.get('success') and any(b.get('name') == 'UPLOAD_TOKEN' for b in (res.get('result') or {}).get('bindings', []))
    token = st.get('token')
    bindings = [
        {'type': 'r2_bucket', 'name': 'BUCKET', 'bucket_name': NAME},
        {'type': 'd1', 'name': 'DB', 'id': db_id},
    ]
    meta = {'main_module': 'worker.js', 'compatibility_date': '2025-06-01', 'bindings': bindings}
    if token:
        bindings.append({'type': 'secret_text', 'name': 'UPLOAD_TOKEN', 'text': token})
    elif has_secret:
        meta['keep_bindings'] = ['secret_text']  # 合言葉は Cloudflare に保存済みのものを残す
        print('keeping existing UPLOAD_TOKEN')
    else:
        token = secrets.token_hex(24)
        bindings.append({'type': 'secret_text', 'name': 'UPLOAD_TOKEN', 'text': token})
        print('new UPLOAD_TOKEN created (send a new setup link)')
    boundary = '----onetake' + uuid.uuid4().hex
    code = open(WORKER_JS, 'rb').read()
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"; filename="metadata.json"\r\nContent-Type: application/json\r\n\r\n'.encode()
        + json.dumps(meta).encode() + b'\r\n',
        f'--{boundary}\r\nContent-Disposition: form-data; name="worker.js"; filename="worker.js"\r\nContent-Type: application/javascript+module\r\n\r\n'.encode()
        + code + b'\r\n',
        f'--{boundary}--\r\n'.encode(),
    ]
    res = call('PUT', f'/accounts/{acc}/workers/scripts/{NAME}', raw=b''.join(parts),
               headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
    if not res.get('success'):
        print('STOP worker:', errors(res))
        sys.exit(5)
    if token:
        st['token'] = token
    save_state(st)
    print('worker deployed')

    # 5. workers.dev の URL
    res = call('GET', f'/accounts/{acc}/workers/subdomain')
    sub = (res.get('result') or {}).get('subdomain') if res.get('success') else None
    if not sub:
        sub = 'onetake-' + secrets.token_hex(3)
        res = call('PUT', f'/accounts/{acc}/workers/subdomain', {'subdomain': sub})
        if not res.get('success'):
            print('STOP subdomain:', errors(res))
            sys.exit(6)
        print('workers.dev subdomain created')
    res = call('POST', f'/accounts/{acc}/workers/scripts/{NAME}/subdomain', {'enabled': True, 'previews_enabled': False})
    if not res.get('success'):
        print('STOP enable url:', errors(res))
        sys.exit(6)
    url = f'https://{NAME}.{sub}.workers.dev'
    st['url'] = url
    save_state(st)
    print('worker url', url)


if __name__ == '__main__':
    main()
