# Simple Emergency Switch

[![a11v lab](https://a11v.dev/badge.svg)](https://a11v.dev/simple-emergency-switch)

配信中に緊急地震速報（警報）を受け取ると、OBSの映像を事前に選んだシーンに自動で切り替えます。

たとえば、カメラを映しているシーンから「離席中」の画面に切り替えられます。揺れに反応する様子や声から、視聴者に住んでいる地域を推測されるリスクを減らすためのプラグインです。

![模擬警報で配信中の映像から離席中の映像に切り替わる様子](.soko-kun/image.gif)

[配信プラグイン倉庫くん](https://soko-kun.a11v.dev/plugins/allegromoltov/simple-emergency-switch) にも掲載しています。

## 使う前に

- 全国の警報に反応します。配信場所が警報の対象地域に含まれていなくても切り替わります。
- 配信や録画は続きます。元のシーンには手動で戻してください。
- 音声設定は変わりません。OBSのグローバル音声デバイスで設定したマイクやデスクトップの音声が、切り替え後も配信に流れる場合があります。

模擬警報で動作を確認しました。実際の警報による切り替えは未検証です。警報の受信やシーンの切り替え、スマートフォンの警報音より早い動作を保証しません。防災や避難の判断に使わないでください。

## インストール

動作確認環境はWindows x64版のOBS Studio 33.0.3です。

1. [最新リリース](https://github.com/AllegroMoltoV/simple-emergency-switch/releases/latest)からWindows用のZIPをダウンロードします。ZIPのSHA-256がリリースに記載された値と異なる場合は、インストールを中止してください。
2. OBSを終了してZIPを展開します。中の`simple-emergency-switch`フォルダーを`C:\ProgramData\obs-studio\plugins`にコピーします。ポータブル版の場合は、OBSのルートにある`plugins`にコピーします。
3. コピーしたフォルダーの直下に`simple-emergency-switch.dll`と`data`フォルダーがあることを確認し、OBSを起動します。

アンインストールするときは、OBSを終了してコピーした`simple-emergency-switch`フォルダーだけを削除します。

## 配信前に録画で試す

1. OBSで離席用のシーンを作ります。シーンの中に別のシーンを入れている場合は、その中のカメラやマイクも確認します。
2. 「ツール」→「Simple Emergency Switch」を開き、「切り替え先シーン」で離席用のシーンを選びます。
3. 普段の配信シーンで録画を始め、「切り替えをテスト」を押します。テストでも実際にシーンが切り替わります。
4. 録画を止めて再生し、離席中の映像にカメラが映らず、マイクの音声も入っていないことを確認します。
5. 元のシーンに手動で戻し、「有効にする」にチェックを入れます。

### 切り替え後も音声が入るとき

OBSの「設定」→「音声」で、グローバル音声デバイスのマイクとデスクトップ音声を無効にします。「音声入力キャプチャ」や「音声出力キャプチャ」を普段の配信シーンだけに追加します。ほかの配信にも影響するため、変更後にもう一度録画して両方のシーンの音声を確認してください。

## 配信を始めたら

「ツール」→「Simple Emergency Switch」を開き、次の2項目を確認します。

| 項目 | 自動切り替えの準備ができたときの表示 |
|---|---|
| 中継サーバーとの接続 | 接続済み |
| 警報の監視状態 | 監視中 |

「接続済み」でも「監視不可」の間は自動で切り替わりません。

### 警報を受け取ったとき

OBSに切り替え理由、シーン名、発表時刻が表示されます。すでに切り替え先シーンを配信している場合も通知の対象です。通知を開いたままでもOBSを操作できます。

元のシーンに戻した後も、別の地震の警報を受け取ると再び切り替わります。

Windowsの設定に応じて通知音が鳴ります。画面キャプチャに通知が映り込んだり、デスクトップ音声に通知音が入ったりする場合があります。

通知の「Wolfx」から情報提供元のサイトを開けます。[気象庁の発表状況](https://www.data.jma.go.jp/eew/data/nc/pub_hist/)に警報が掲載されるまで、発表後10〜30分程度かかります。

### シーンの切り替え中に警報を受け取ったとき

フェードが終わるまで自動切り替えを待ちます。その間も映像や音声が視聴者に届きます。離席用のシーンから戻るときは、カットや短いフェードを使ってください。

手動のトランジションバーを途中で止めたままにすると、警報の発表から30秒で自動切り替えを断念します。待機中に「有効にする」をオフにすると、再びオンにしても同じ地震の続報では切り替わりません。

## 通信とプライバシー

「切り替え先シーン」を選んで「有効にする」にチェックを入れると、配信中だけ中継サーバー（`wss://eew.a11v.dev/ws`）に接続します。接続先にIPアドレスが伝わります。プラグインから位置情報、シーン名、配信情報、音声、映像、識別子を送信しません。

運用者の受信機や自宅回線が停止すると、自動切り替えができません。同じグローバルIPアドレスから同時に接続できるOBSは5台までです。短時間に接続が集中した場合も、中継サーバーが新しい接続を一時的に断ることがあります。プラグインが自動で再接続を試みます。

## 開発者向け資料

ローカル試験版の接続先は同じPCの`127.0.0.1:8787`です。

| 目的 | 参照先 |
|---|---|
| ローカルで試す | [ビルドと検証](docs/build.md)・[デプロイ](docs/deploy.md) |
| 画面と通信を確認する | [用語](docs/term.md)・[通信仕様](docs/protocol.md) |
| 構成を理解する | [構成図](docs/architecture.md)・[設計判断](docs/decision.md)・[技術調査](docs/research.md) |
| 提供条件を評価する | [セキュリティ](docs/security.md)・[費用](docs/cost.md)・[試験結果](docs/test-results.md)・[PoC の結論](docs/poc-findings.md) |

`plugin/` に C++ のプラグイン、`relay/` に TypeScript の中継、`tools/` に模擬上流と試験クライアントを収めています。

## ライセンスと情報源

ソースコードと独自に作成したロゴに[GPL-2.0-or-later](LICENSE)を適用します。配布用ZIPにOBS Studio、Qt、libcurlを同梱していません。

動作例のGIFには、[VRM Actor](https://github.com/AllegroMoltoV/vrm-actor)で表示した「あれぐろもると」のアバターが映っています。GIFとアバターは上記のGPLの対象外です。アバターの利用については[あれぐろもるとの二次利用ガイドライン](https://www.allegromoltov.jp/guidelines)をご覧ください。配布用ZIPにGIF、VRMモデル、VRM Actorを同梱していません。自動切り替えにVRM Actorの導入は不要です。

[Wolfx Project](https://www.wolfx.jp/docs/websocket)を通じて気象庁の情報を受信します。[Wolfxの利用規約](https://wolfx.jp/legal/terms/)をご覧ください。

## 更新情報

- 0.1.2で倉庫くんの掲載名を「シンプル緊急事態スイッチ / Simple Emergency Switch」に変更しました。プラグインの動作は0.1.1と同じです。
- 0.1.1で配信中のシーン切り替えと監視状態の表示に対応しました。Windows x64用の試作版です。

---

<img src="https://raw.githubusercontent.com/AllegroMoltoV/a11v-dev/main/site/assets/logo-on-light.svg#gh-light-mode-only" alt="a11v lab" width="120"><img src="https://raw.githubusercontent.com/AllegroMoltoV/a11v-dev/main/site/assets/logo-on-dark.svg#gh-dark-mode-only" alt="a11v lab" width="120">

by [a11v lab](https://a11v.dev/simple-emergency-switch).

a11v lab のロゴは、このリポジトリのライセンスの対象外です。 / The a11v lab logo is not covered by this repository's license.
