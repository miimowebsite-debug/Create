"""ビジネス用（rec/biz/）の HTML を、個人用の HTML から作る。
個人用の index.html / watch.html / cam.html を直したら、このスクリプトをもう一度実行する:
    python3 rec/tools/make-biz.py
JavaScript とスタイルは個人用と共通（../app.js など）。見た目の違いは biz.css で上書きする。
"""
import pathlib, re

REC = pathlib.Path(__file__).resolve().parent.parent
OUT = REC / 'biz'
OUT.mkdir(exist_ok=True)

FONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Noto+Sans+JP:wght@400;500;700;900&display=swap">'
ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='6' y='6' width='20' height='20' rx='5' fill='%231F3A66'/%3E%3C/svg%3E"

for name in ['index.html', 'watch.html', 'cam.html']:
    s = (REC / name).read_text()
    # 共通のファイルは1つ上の階層から読む
    s = re.sub(r'(href|src)="(style\.css|app\.js|watch\.js|cam\.js)"', r'\1="../\2"', s)
    # フォントと色の上書き
    s = re.sub(r'<link rel="stylesheet" href="https://fonts\.googleapis\.com/css2\?[^"]+">', FONTS, s)
    s = s.replace('<link rel="stylesheet" href="../style.css">', '<link rel="stylesheet" href="../style.css">\n    <link rel="stylesheet" href="../biz.css">')
    s = re.sub(r'<link rel="icon" href="[^"]+">', f'<link rel="icon" href="{ICON}">', s)
    # 名前
    s = s.replace('One Take カメラ', 'One Take Business カメラ')
    s = s.replace('<title>One Take</title>', '<title>One Take Business</title>')
    s = s.replace('</span>One Take</a>', '</span>One Take <span class="brand-tag">Business</span></a>')
    s = s.replace('</span>One Take</span>', '</span>One Take <span class="brand-tag">Business</span></span>')
    s = s.replace('<html lang="ja">', '<html lang="ja" class="biz">')
    # 注意書きは doctype の次の行に（先頭に置くと古い表示方式になってしまう）
    s = s.replace('<!doctype html>\n', '<!doctype html>\n<!-- このファイルは rec/tools/make-biz.py で作っています。直接は直さないでください -->\n', 1)
    (OUT / name).write_text(s)
    print('wrote', OUT / name)
