# One Take を新しく組み立てる手順（Claude Code 向けの指示書）

あなた（Claude）は、利用者のために **One Take** を組み立てます。One Take は Loom の代わりに使う、無料の画面録画ツールです。この指示書の手順どおりに進めてください。元のコードは https://github.com/miimowebsite-debug/Create の `rec/` にあり、公開されています。

## できあがるもの
- 利用者の GitHub Pages で動く録画アプリ（個人用 `…/rec/` とビジネス用 `…/rec/biz/` の2つ）
  - 録画（画面＋カメラ・画面・カメラ）、一時停止・再開、自動テロップ、録画後の文字起こし
  - MP4 ダウンロード、共有リンク、視聴ページでのコメント、YouTube への非公開保管、スマホをカメラにする（QR コード）
- 利用者の Cloudflare アカウントの、Worker `onetake`、R2 バケット `onetake`、D1 データベース `onetake`
- アプリにクラウドの設定を自動で入れる「設定用リンク」（個人用・ビジネス用）

機能と使い方は `rec/README.md`、仕組みは `rec/HANDOFF.md` にあります。作業の前に両方を読んでください。

## 利用者とのやりとり
- 利用者は専門家ではない前提で話します。日本語で、専門用語はかみくだきます。
- 利用者の作業は、アカウントを作る、カードを登録する、トークンを作る、承認する、の4つだけで済むようにします。それ以外はあなたが行います。
- 利用者がする画面操作は、ボタンやメニューの名前をそのまま書いて、1つずつ案内します。分からないときは画面写真を送ってもらいます。
- 合言葉（UPLOAD_TOKEN）や Cloudflare のトークンを、チャットに貼ってもらってはいけません。トークンは、Claude Code の安全な入力欄（`request_credential`）か環境変数で受け取ります。
- 利用者のリポジトリへの統合や公開など、外から見える操作の前には、毎回承認をもらいます。

## 守ること（とても大事）
- **料金がかからない仕組みを弱めないでください。** `rec/worker/worker.js` は、R2 への呼び出しをすべて D1 の帳簿に記録してから実行し、無料枠の手前（保存量 9GB、書き込み月90万回、読み込み月900万回）で止めます。帳簿が使えないときも止めます。上限の値を上げたり、帳簿を通さずに R2 を呼んだりする変更はしないでください。
- Cloudflare の無料枠はアカウント全体で1つです。R2 バケットや Worker を、One Take 用に追加で作らないでください。個人用とビジネス用は、同じ Worker・R2・D1 を共有して、合計で上限を守る作りになっています。
- Workers と D1 は Free プランのまま使うよう、利用者に伝えてください。

## 手順

### 1. 利用者のリポジトリを用意する
- このセッションに、利用者の GitHub リポジトリ（GitHub Pages で公開するもの）が付いていることを確かめます。なければ、利用者に新しい **公開（Public）** リポジトリを作ってもらい、それをこのセッションに付けてもらいます。リポジトリ名は `onetake` などがおすすめです。
- 元のコードを取ってきて、`rec/` フォルダを**そのままの名前で**、利用者のリポジトリの一番上に置きます。ビジネス用の切り替えがアドレスの `/rec/biz/` を見ているので、フォルダ名は変えないでください。
  ```sh
  git clone --depth 1 https://github.com/miimowebsite-debug/Create /tmp/onetake-src
  cp -r /tmp/onetake-src/rec ./rec
  mkdir -p .github/workflows && cp /tmp/onetake-src/.github/workflows/pages.yml .github/workflows/pages.yml
  touch .nojekyll
  ```
- 一番上に、`rec/` へ移動するだけの `index.html` を置きます（すでにサイトがある場合は置かずに、`rec/` へのリンクだけを足します）。
  ```html
  <!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=rec/"><a href="rec/">One Take を開く</a>
  ```
- `rec/HANDOFF.md` の「利用者について」の節は、元の作者についての記述です。新しい利用者の内容に書き換えるか、消してください。

### 2. GitHub Pages を公開する
- `.github/workflows/pages.yml` は、デフォルトブランチへの push で公開します。
- リポジトリの Pages の公開元が「GitHub Actions」になっていなければ、利用者に案内します。案内する操作は「Settings → Pages → Build and deployment → Source を **GitHub Actions** にする」です。`gh api -X POST repos/{owner}/{repo}/pages -f build_type=workflow` で設定できる環境なら、あなたが行ってかまいません。
- 承認をもらってからデフォルトブランチに統合し、Actions の「Deploy to GitHub Pages」が成功するのを確かめます。アプリのアドレスは `https://<ユーザー名>.github.io/<リポジトリ名>/rec/` になります。
- デプロイの最後の段階が、GitHub 側の一時的な不具合で失敗することがあります。その場合は、失敗したジョブを再実行してください。

### 3. Cloudflare を用意する（利用者の作業は3つ）
利用者には、次の3つだけをお願いします。
1. https://dash.cloudflare.com/sign-up で無料アカウントを作る（確認メールのリンクも押す）
2. 左メニュー「R2 Object Storage」で、カードを登録して R2 を有効にする（無料枠の手前で止める仕組みがあるので請求は起きない、と伝える）
3. API トークンを作る
   - 右上の人のマーク →「My Profile」→「API Tokens」→「Create Token」→「Custom」（「Start from scratch」）を選び、名前は `onetake`
   - Permissions に次の4つを追加する: Account → **Workers Scripts → Edit**、Account → **Workers R2 Storage → Edit**、Account → **D1 → Edit**、Account → **Account Settings → Read**
   - 有効期限（Token expiration）は7日程度にする
   - 作成して、表示されたトークンをコピーする

トークンの受け取り方は、環境によって変えます。
- **Claude Code のクラウド環境**: `request_credential` を、ホスト `api.cloudflare.com`、bearer で呼びます。スマホの Claude アプリでは入力欄が出ないことがあるので、そのときはパソコンのブラウザで claude.ai を開いてもらいます。
- **利用者のパソコンで動く Claude Code**: 環境変数 `CLOUDFLARE_API_TOKEN` に入れてもらいます。トークンはチャットに貼らせないでください。

### 4. Worker・R2・D1 をまとめて作る
```sh
python3 rec/tools/cf_setup.py
```
- R2 バケット・D1 データベースを作り、Worker を公開して、R2（`BUCKET`）・D1（`DB`）・合言葉（`UPLOAD_TOKEN`、自動で作る）を結び付けます。workers.dev の URL も有効にします。
- 合言葉と Worker の URL は、状態ファイル `~/.onetake_cf_state.json` に保存されます。リポジトリには入れないでください。
- 「STOP r2」と出たら、R2 がまだ有効になっていません。利用者に手順3の2を案内してください。
- 確認のため、Cloudflare の API で、Worker の設定に BUCKET・DB・UPLOAD_TOKEN の3つが結び付いていることと、workers.dev が有効なことを見ます（`/accounts/{id}/workers/scripts/onetake/settings` と `/subdomain`）。

### 5. 設定用リンクを渡す
```sh
python3 rec/tools/setup_link.py https://<ユーザー名>.github.io/<リポジトリ名>/rec/
```
- 個人用とビジネス用の2つのリンクが出ます。利用者に、録画に使うパソコンの Chrome で開いてもらいます。「クラウドの設定が完了しました」と出れば完了です。
- リンクには合言葉が入っているので、本人以外に渡さないよう伝えてください。
- スマホからも動画を取り込みたい場合は、スマホでも同じリンクを1回開いてもらいます。

### 6. 動いたことを確かめてもらう
利用者に、次の3つを試してもらいます。
- 30秒ほど録画して「完了して保存」を押す
- 共有リンクができるのを待ち、別の端末（できれば iPhone）で再生する
- 録画の画面の「文字起こし」で、全文をコピーする

### 7. （任意）YouTube への保管
- アプリの「クラウドの設定」→「Google の設定のしかた」の手順を、利用者に案内します。Google Cloud でクライアント ID を作り、設定欄に貼ってもらいます。
- 個人用とビジネス用で別の YouTube アカウントを使う場合は、Google Cloud の「テストユーザー」に両方の Gmail を追加してもらいます。

## 見た目や名前を変えたいとき
- 個人用の見た目は `rec/style.css`、ビジネス用は `rec/biz.css` で変えます。
- 名前は `rec/config.js`（`name`）と各 HTML の `<title>`・ロゴで変えます。
- `rec/biz/*.html` は直接直さないでください。個人用の HTML を直したら、`python3 rec/tools/make-biz.py` を実行してビジネス用を作り直します。
- `rec/worker/worker.js` を直したら、`python3 rec/tools/cf_setup.py` を実行して Cloudflare に反映します。合言葉は Cloudflare に保存済みのものが残ります。

## 困ったとき
- **iPhone で再生できない**: `rec/HANDOFF.md` の MP4 の節を見てください。`ffmpeg -c copy -movflags +faststart` の出力と、ファイルの作りを見比べると原因が見つけやすいです。
- **Chrome で iPhone の連係カメラが出ない**: アプリの「スマホをカメラにする（QR コード）」を案内してください。向きが合わないときは「回転」ボタンで直せます。
- **ブラウザでの自動テストが自動モードで止められる**: ブラウザのプライバシー機能を切るフラグや、外部ライブラリの差し替え、エラーを結果から除く書き方などを使わず、そのままの状態でテストしてください。
