# Windows でのビルドとローカル検証

Windows x64 で、CMake 4.2.1、Visual Studio 2026 の C++ 開発環境、Windows SDK 10.0.26100.0、Node.js 24.14.0 を使う。コマンドをリポジトリのルートから PowerShell で実行する。

## プラグイン

通常版は既定の設定でビルドする。ローカル試験版に `SES_LOCAL=ON` を指定する。遠隔試験専用の `SES_REMOTE_TEST=ON` と併用できない。遠隔試験版はプロセス環境変数 `SES_TEST_SUBDOMAIN` と `SES_TEST_TOKEN` を必要とし、専用の workers.dev 中継だけに接続する。認証情報をファイルに保存せず、試験用DLLを配布物に含めない。

通常の OBS への影響を避けるため、OBS Studio 33.0.3 の Windows x64 ZIP を `.tmp/portable` に展開し、直下に空ファイル `portable_mode` を置く。配信先やプロファイルを普段の環境からコピーしない。

```powershell
cmake -S . -B build-local -G "Visual Studio 18 2026" -A x64 -DSES_LOCAL=ON
cmake --build build-local --config RelWithDebInfo
cmake --install build-local --config RelWithDebInfo --prefix .tmp/portable
```

SDK の指定がない場合、[構築設定](../plugin/sdk.cmake) が OBS 33.0.3 と obs-deps 2026-10-23 を取得し、SHA-256 を照合してビルドディレクトリ内で構築する。取得済みの ZIP を使う場合、構成時に `-DSES_ARCHIVES=アーカイブの絶対パス` で保存ディレクトリを指定する。構築済みの SDK を使う場合、CMAKE_PREFIX_PATH に x64 依存、Qt6 x64、libobs のインストール先を順に指定する。

すべての構成でMSVCのスタック保護`/GS`を指定する。メモリの不正アクセスを検査する場合、AddressSanitizerを導入済みのVisual Studioを選び、ローカル試験版の構成時に`-DSES_ASAN=ON`を追加する。Visual Studio 2022で検査版のビルドを確認した。2022を使う場合は別のビルドディレクトリで`-G "Visual Studio 17 2022"`を指定する。検査用DLLを読み込む専用OBSから、対応するx64版ASanランタイムを参照できるようにする。

通常版は別のディレクトリで構築する。本番中継に接続するため、模擬警報の検証に使わない。

```powershell
cmake -S . -B build -G "Visual Studio 18 2026" -A x64 -DSES_LOCAL=OFF
cmake --build build --config Release
cmake --install build --config Release --prefix build/package
./tools/package.ps1 -Package build/package -Archive build/simple-emergency-switch-0.1.1-windows-x64.zip
```

通常版の出力先には空のディレクトリを使う。PowerShell 7で実行する。検査では本番接続先、同梱物、原本と翻訳・ライセンスの一致、圧縮前後の全ファイルのハッシュを照合する。既存のZIPを上書きしない。

## リリース候補の検査

[GitHub Actions](../.github/workflows/check.yml)で中継の自動試験とWindows版のビルドを実行する。同じリポジトリ内のプルリクエストでは専用OBSの検査も行う。手動実行時にこの検査を行うには、既定でオフの`obs_test`をオンにする。

専用OBSの検査では、GitHubのWindowsランナーで公式OBSのZIPをSHA-256と照合し、専用のポータブル環境に通常版ZIPを展開する。OBSを配信せずに起動して終了し、シーンコレクションに保存された初期設定を確認する。警報による切り替えの確認には別途ローカル試験版を使う。

`v0.x.y`形式のタグを送信すると、mainの履歴とバージョンを照合し、専用OBSの検査も行う。検査に成功したZIPにビルド来歴の証明を付け、リポジトリ、タグ、コミット、ワークフローを検証して下書きを作る。自動で公開しない。公開前に下書きのZIPとSHA-256を確認し、不変リリースの設定と倉庫くんの事前検査を確認する。

## 中継

```powershell
npm --prefix relay ci
npm --prefix relay run check
npm --prefix relay test
npm --prefix relay run simulator
```

自動試験で1台、10台、30台、100台の同時接続を再現する。最後のコマンドでWolfxダミーサーバー、PC受信機、中継と操作画面を起動する。中継に8787、模擬上流に8788、操作画面に8789を使う。すべてループバックだけで待ち受ける。実際のWolfxと本番用Workerへ接続しない。

## 実際の出力を確認する手順

1. 専用 OBS の起動前にローカルの受信先を用意する。FFmpeg の例を以下に示す。出力先に未使用のファイル名を選ぶ。事前に `.tmp` を作成する。
2. `.tmp/portable/bin/64bit` を作業ディレクトリにして `obs64.exe --portable` を起動する。専用のプロファイルで配信先をカスタムの `rtmp://127.0.0.1:19476/live`、ストリームキーをローカル試験専用の `demo` にする。
3. 見た目の異なる 2 シーンを作り、[配信前の確認](../README.md#配信前の確認)を行う。配信開始後に「監視中」を確認する。
4. [ローカル操作画面](http://127.0.0.1:8789/)で「警報」を押し、プログラムと受信した映像を確認する。手動で戻して続報を送り、再度切り替わらないことを確認する。スタジオモードでも繰り返す。
5. 配信終了後に専用OBSを閉じ、模擬サーバーをCtrl+Cで終了する。受信ファイルの映像と音声を確認する。

```powershell
ffmpeg -listen 1 -i rtmp://127.0.0.1:19476/live/demo -c copy .tmp/2026-12-17-0090-demo.flv
```

| 操作 | 期待する結果 |
|---|---|
| 警報 | 新しい地震IDで1回切り替える。 |
| 手動復帰後に続報 | 同じ地震で再発動しない。 |
| 予報、取消、訓練 | 切り替えない。 |
| 通信切断、通信復旧 | 監視不可に移り、再接続後に監視中に戻る。 |
| 生存通知停止、生存通知再開 | 最後の通知から約120秒後に監視不可に移り、通知再開後に監視中に戻る。 |

従来のP2P形式を調べる場合だけ、別途`npm --prefix relay run dev`と`tools/send.mjs`を使う。同時に起動しない。
