# One Take 引き継ぎメモ

新しい会話でこの続きをするときは、最初にこのファイルを読んでください。使い方の説明は [README.md](README.md) にあります。

## 何をしているアプリか
Loom の代わりに使う、無料の画面録画ツールです。録画、自動テロップ、一時停止・再開、共有リンク、コメント、MP4 ダウンロード、YouTube への非公開保管ができます。

| | 個人用（発信用） | ビジネス用 |
| --- | --- | --- |
| アドレス | https://miimowebsite-debug.github.io/Create/rec/ | https://miimowebsite-debug.github.io/Create/rec/biz/ |
| デザイン | くすみローズ × グレージュ、BIZ UDPゴシック | 白 × ネイビー、Inter ＋ Noto Sans JP（`biz.css`） |
| ブラウザ内の保存名 | `onetake.*` / IndexedDB `onetake` | `onetake-biz.*` / IndexedDB `onetake-biz` |
| 録画 ID | 「l」を含まない9文字 | 必ず「l」で始まる |
| YouTube | 個人のアカウント | ビジネスのアカウント（アップロードのたびにアカウントを選ぶ） |

## 仕組み
- **アプリ本体**: `rec/` にある静的サイトで、GitHub Pages で公開しています。ビジネス用の HTML は `rec/tools/make-biz.py` で個人用から作っているので、`rec/biz/*.html` は直接直さないでください。個人用の HTML を直したら、スクリプトを実行し直します。
- **個人用・ビジネス用の切り替え**: `rec/config.js` がアドレス（`/rec/biz/` かどうか）を見て切り替えます。JavaScript と `style.css` は共通です。
- **クラウド**: Cloudflare の Worker（`onetake`、`https://onetake.miimowebsite.workers.dev`）と R2 バケット `onetake`、D1 データベース `onetake` を使っています。コードは `rec/worker/worker.js` です。**個人用とビジネス用で同じものを共有しています**。無料枠はアカウント全体で1つなので、2つ合わせて上限で止めるためです。一覧は録画 ID で振り分けています。
- **料金がかからない仕組み**: R2 へのやりとりはすべて、D1 の帳簿に回数を記録してから実行します。保存量 9GB、書き込み月90万回、読み込み月900万回で止め、帳簿が使えないときも止めます。詳しくは README の「料金がかからない仕組み」にあります。この仕組みは弱めないでください。
- **スマホをカメラにする**: `rec/phonecam.js`（パソコン側）と `rec/cam.html` / `rec/cam.js`（スマホ側）です。WebRTC の接続の受け渡しだけを Worker と D1 で行います（`/api/pair`、`/p/<code>`）。
- **YouTube**: `rec/youtube.js` です。Google Identity Services で許可をもらい、YouTube Data API で**非公開**アップロードします（審査なしで使える範囲）。クライアント ID は利用者が Google Cloud で作って設定画面に入れます。
- **YouTube の予約（パソコンが閉じていても送る）**: 詳細画面の「YouTube に保管を予約」で、クラウドの `meta.json` に目印 `ytQueue` を付けます。非公開リポジトリ miimowebsite-debug/dopperu の GitHub Actions（`.github/workflows/onetake-to-youtube.yml`、`obsidian_scripts/onetake_to_youtube/`）が3時間ごとにクラウドを見回り、予約された動画を YouTube に非公開で上げ、`meta.json` に `youtube` を書いてクラウドの動画を消します。止まったときは `ytQueue.error` に理由を書き、アプリはそれを表示します。アプリは次に開いたとき、この端末の動画を消して「保管済み」にします（`app.js` の `finishYouTube`）。Worker は変えていません（今ある `/api/list`・`/api/obj`・`/api/rec` を使う）。
- **文字起こし（2026-12-08 から2段構え）**: 録画中は今までどおりブラウザの音声認識（`recorder.js` の `Captioner`、Chrome の Web Speech API）で文字にします。対応している Chrome では、録画に使っているマイクの音を `start(track)` で直接渡します。ただし利用者の Mac の Chrome 158 では、エラーも結果も返さずに何も文字にならないことが分かりました。そこで、1文字も取れなかった録画は、詳細画面を開くと**録画の音声から自動で文字にします**（`asr.js` と `asr-worker.js`、Whisper small を transformers.js で動かす。WebGPU が使えればそれ、だめなら WASM）。音声はどこにも送らず、モデル（約252MB）は jsdelivr / Hugging Face から初回だけ読み込んでブラウザに残します。区切りは最大15秒で、無音のところで切っています（28秒だと途中の文が抜けました）。作ったテロップには `cuesFrom: 'asr'` を付け、全文表示では句読点のままつなげます。詳細画面の「録画の音声から作り直す」で、いつでも作り直せます。録画のときの記録（`capInfo`）は、文字にならなかった理由を出すのに使っています。
- **MP4**: Chrome の細切れ MP4 を、`rec/remux.js` で普通の MP4 に組み直しています。iPhone（Safari / AVFoundation）は MP4 の決まりに厳しく、最初のやり方では再生できませんでした（2026-12-01）。原因は、`mvhd` の next_track_ID が 0、音声トラックの変換行列が全部 0、音声 `esds` に SLConfigDescriptor がない、の3点です。今は直していて、組み直しのやり方に `FLAT_VERSION`（今は 3）を付けています。v2 でも再生できない録画がありました（2026-12-02、`lg2msyyvjf`）。原因は、tkhd（version 1）の duration を書く位置が 4 バイトずれていて、トラックの長さが 0 になっていたことです。v3 で直し、あわせて edts/elst、音声の alternate_group=1、avc1 の予約欄を 0・avcC を先頭、決まりどおりの dinf にして、ffmpeg の出力と同じ形にそろえました。古い版で組み直した録画は、開いたときに組み直し、共有済みなら「iPhone で再生できるように直す」ボタンで送り直します。`ffmpeg -c copy -movflags +faststart` の出力と見比べると、違いを確かめやすいです。
- **長い録画の組み直し（2026-12-18）**: 40分ほどの録画（`lrrvxfdxv2`）で、目次の表を `...配列` で関数に渡していたためにスタックがあふれ、組み直しが失敗して細切れ MP4 のまま共有されていました（iPhone で再生できない）。`u32s` / `u64s` でまとめて書き出すように直しました。短い録画の出力は前とバイト単位で同じです。組み直せていなかった録画は、詳細画面を開いたときに `refreshFlat` が組み直し、共有済みなら「iPhone で再生できるように直す」ボタンを出します。

## 公開のしかた
1. 作業ブランチ（このセッションでは `claude/great-hypatia-te2igu`）にコミットして push します。
2. 公開用のデフォルトブランチ `claude/mindmap-tool-dqsuy6` への PR を作って統合すると、GitHub Actions が Pages に公開します。
3. **公開の前に、毎回利用者に承認をもらっています。** 利用者は「承認作業だけしたい」という方針です。
4. デプロイの最後の段階が GitHub 側の一時的な不具合で失敗することがあります。その場合は失敗したジョブを再実行すれば通ります。

## Worker を更新するとき
- `rec/worker/worker.js` を直したら、Cloudflare にも反映が必要です。
- `request_credential` で `api.cloudflare.com` 用の API トークンを入れてもらってから、`python3 rec/tools/cf_setup.py` を実行します。必要な権限は Workers Scripts Edit、Workers R2 Storage Edit、D1 Edit、Account Settings Read です。
- 前回のトークンは作成から7日で切れる設定なので、新しく作ってもらう必要があります。作り方は利用者に案内済みです（「Start from scratch」で上の4権限を追加）。
- アプリに入っている合言葉（UPLOAD_TOKEN）は、状態ファイル（`~/.onetake_cf_state.json`、リポジトリには入れない）がなくても、Cloudflare に保存済みのものをそのまま残します。
- 状態ファイルがないと「設定用リンク」（`#setup=` 付きの URL）は作り直せません。どうしても必要なら、合言葉を新しく作り直し、両方のアプリに新しい設定用リンクを送ります。

## 利用者について
- 日本語でやりとりします。専門用語はかみくだいて説明します。
- ターミナル操作はできません。Cloudflare や Google の画面操作も初めてなので、手順は画面の名前どおりに、1つずつ書きます。分からないときは画面写真を送ってくれます。
- 使っているのは Mac ＋ iPhone です。Chrome では連係カメラの iPhone が出なくなったため（Safari では出る）、QR コードでスマホをカメラにする方式と「回転」ボタンを用意しました。
- スマホの Claude アプリでは、トークンの入力欄が出せないことがありました。パソコンのブラウザで claude.ai を開いてもらうと出せます。
- デザインは「シンプルで洗練」「30代女性が好むやわらかさ」（個人用）、「クリーン」（ビジネス用）が好みです。フォントは丸ゴシックではなく、読みやすいものにします。

## まだ確かめていないこと・残っていること
- **ビジネス用（`rec/biz/`）**: ブラウザでの通しのテストは、このセッションでは自動テストが止められてできていません。振り分けの仕組みは確認済みです。公開後に、利用者に1本録ってもらって確かめる必要があります。
- **ビジネス用のクラウド設定**: 個人用の「設定用リンク」の `/rec/` を `/rec/biz/` に変えれば、同じ設定がビジネス用にも入ります（リンクの中身は同じ Worker と合言葉です）。
- **本物の YouTube へのアップロード**: Google の設定（クライアント ID）がまだなので、試せていません。ビジネス用で使う Google アカウントも、Google Cloud の「テストユーザー」に追加する必要があります。
- **本物の iPhone**: QR カメラ、回転、画面収録の取り込みは、まだ試せていません。
- **Safari での録画全般**: まだ試せていません。

## テストのしかた（このセッションでやっていた方法）
- 文字起こし（Whisper）は、`python3 -m http.server` で `rec/` を出し、Playwright で詳細画面を開いて試しました。Hugging Face の `Xenova/transformers.js-docs` にある `japanese-audio.wav` を、ffmpeg で動画にして使います。作業環境の通信先に huggingface.co、us.aws.cdn.hf.co、cdn.jsdelivr.net などが必要です（2026-12-08 に追加済み）。
- `npx wrangler dev`（ローカルの R2 / D1）で Worker を動かします。
- Playwright のブラウザで `https://onetake.test` へのリクエストをローカルの Worker に回し、偽カメラ（`--use-fake-device-for-media-stream`、スライドの y4m）で録画します。
- ブラウザのプライバシー機能を切るフラグや、外部ライブラリの差し替え、エラーを結果から除く書き方などは、自動モードで止められることがありました。テストはそのままの状態で行ってください。
