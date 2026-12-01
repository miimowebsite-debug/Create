"""アプリにクラウドの設定を自動で入れる「設定用リンク」を作る。
cf_setup.py を実行したあとに使う（状態ファイルの Worker の URL と合言葉を使う）:
    python3 rec/tools/setup_link.py https://<ユーザー名>.github.io/<リポジトリ名>/rec/
個人用とビジネス用の2つのリンクを出す。リンクには合言葉が入っているので、本人にだけ渡す。
"""
import base64, json, os, sys

STATE = os.environ.get('ONETAKE_STATE') or os.path.expanduser('~/.onetake_cf_state.json')


def main():
    if len(sys.argv) < 2:
        sys.exit('使い方: python3 rec/tools/setup_link.py https://<ユーザー名>.github.io/<リポジトリ名>/rec/')
    base = sys.argv[1].rstrip('/') + '/'
    if not base.endswith('/rec/'):
        sys.exit('アドレスは …/rec/ で終わる形にしてください（ビジネス用の切り替えが rec/biz/ を見ているため）')
    try:
        st = json.load(open(STATE))
    except FileNotFoundError:
        sys.exit('状態ファイルがありません。先に cf_setup.py を実行してください（合言葉を新しく作ったときだけリンクを作れます）')
    if not st.get('url') or not st.get('token'):
        sys.exit('状態ファイルに Worker の URL か合言葉がありません')
    payload = base64.urlsafe_b64encode(json.dumps({'url': st['url'], 'token': st['token']}, separators=(',', ':')).encode()).decode().rstrip('=')
    print('個人用    :', base + '#setup=' + payload)
    print('ビジネス用:', base + 'biz/#setup=' + payload)


if __name__ == '__main__':
    main()
