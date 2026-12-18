# 技術調査

2026 年 12 月 17 日に仕様、更新履歴、実装、試験データを確認した。[実測結果](test-results.md) と [設計判断](decision.md) を分けて記録する。

## P2P 地震情報

[開発者向けページ](https://www.p2pquake.net/develop/) から [API v2.3.0 の定義](https://www.p2pquake.net/swagger-ui/specification.yaml) をたどり、`/ws`、BasicData、EEW を照合した。WebSocket でテキストフレームごとに JSON オブジェクトが届く。配信品質の保証がなく、障害復旧時に再配信されない。提供者は緊急地震速報としての利用を推奨していない。公称の処理遅延をエンドツーエンドの保証値に使わない。

| 項目 | 仕様と制約 |
|---|---|
| code | 556 が警報。通常の地震情報、揺れの検知、利用者の報告を除外する。 |
| id / issue.eventId | 前者が電文の ID、後者が地震の識別情報。電文が変わる続報も同じ地震として扱う。 |
| issue.serial | 文字列の情報番号。1 以外も受け付ける。最終報専用の項目を確認できなかった。 |
| cancelled | 取消を表す真偽値。false のみを受け付ける。 |
| test | 任意の真偽値。true と不正な型を除外する。省略の意味と訓練専用の区分を仕様で確認できなかった。 |
| issue.time / time | 前者が発表時刻、後者が受信日時。発表時刻のタイムゾーンを明示する記述を確認できなかった。 |

### 履歴との照合

| 情報源 | 取得件数 | test | 発表時刻 | 受信日時 |
|---|---:|---|---|---|
| 公式仕様の例 | 1 | 省略 | 2022 年 | 例に記載なし |
| 本番履歴で 556 を最大 10 件取得 | 0 | 未確認 | 未確認 | 未確認 |
| 公式サンドボックスの履歴 | 3 | 全件省略 | 2023 年 5～6 月 | 2026 年 12 月 17 日 |

試験環境の電文でも受信日時を使うと古い警報を通す危険がある。実例で確認した追加項目は `user_agent` と `ver`。そのほかの仕様外の最上位項目や未知の issue 項目を含む電文を捨てるため、仕様拡張時に警報を見逃す可能性がある。14 桁の地震 ID、正の整数を表す情報番号と日本標準時の解釈も PoC の制約である。

### 公開されている変換処理

サンドボックスの user_agent に記載された jmaxml-seis-parser-go の [警報変換処理](https://github.com/p2pquake/jmaxml-seis-parser-go/blob/f968083890abcdbff6097fdf7f6e061a97d7815d/converter/vxse2epsp.go#L13-L49) と [時刻整形処理](https://github.com/p2pquake/jmaxml-seis-parser-go/blob/f968083890abcdbff6097fdf7f6e061a97d7815d/converter/common.go#L19-L26) を確認した。issue.time の元は Control.DateTime で、Asia/Tokyo に変換して秒単位で出力する。[気象庁の XML 仕様](https://xml.kishou.go.jp/jmaxml_20160331_format_v1_2.pdf#page=17) は管理部の電文作成・発信時刻とヘッダーの公式発表時刻 ReportDateTime を区別している。T0 を気象庁の公式発表時刻と同一視しない。

この実装では取消処理に続いて「試験」を除外する。「訓練」の除外を同じ関数で確認できなかった。[出力構造](https://github.com/p2pquake/jmaxml-seis-parser-go/blob/f968083890abcdbff6097fdf7f6e061a97d7815d/epsp/jma_eew.go#L4-L15) に test 項目もない。本番での使用バージョン、変換前後の処理、訓練報の実際の配信有無は未確認である。

### 接続と二次利用

[制限強化の告知](https://p2pquake.hatenablog.jp/entry/2026/05/29/005109) と現行の仕様で、接続元 IP アドレスごとに上限 2 本と確認した。超過が続くとアクセスを拒否される場合がある。サンドボックスの 10 分切断を本番の制限に読み替えない。専用の死活監視電文、再試行間隔、共有 IP に対する予約枠を確認できなかった。

[二次利用条件](https://www.p2pquake.net/secondary_use/) で商用・非商用とも利用できる。地図画像や過去の地震情報に個別の条件がある。本製品で地図や過去の地震情報を配布しない。中継固有の品質保証や接続枠の優先権を確認できなかった。Cloudflare で外向き IP をほかの利用者と共有する場合、この中継が 1 接続でも上限に達する可能性がある。

## Cloudflare

- [WebSocket の扱い](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) と[ライフサイクル](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) によると、通常のソケットを受け入れている DO は休止できない。Hibernation API が保持できるのは受け入れた接続であり、外向き接続の永続化には使えない。
- [6 月 19 日の変更](https://developers.cloudflare.com/changelog/post/2026-06-19-outbound-connections-keep-dos-alive/) で、外向き WebSocket が退避を抑える時間に最大 15 分の制限が示された。時間を過ぎても接続自体は動作を続ける。ほかに退避を抑える処理がなければ通常の条件に戻る。
- [互換性フラグ](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) と [10 月 1 日の変更](https://developers.cloudflare.com/changelog/post/2026-10-01-pending-io-keep-alive/) を照合した。互換日 2026-10-01 で `durable_object_io_tasks_prevent_eviction` が既定で有効になる。追加のフラグを指定しない。処理ごとの制限があり、退避防止を保証できない。
- [コード更新](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/) の既定動作は最大 300 秒の延期である。稼働中でも期限が来ると新しいコードで再起動する。即時反映を指定すると延期しない。ランタイムの入れ替えでも接続とメモリが失われ得る。[Alarm](https://developers.cloudflare.com/durable-objects/api/alarms/) は少なくとも 1 回の実行を保証するが、失った接続を復元しない。下流の再接続を契機に上流を開く。
- [配置のヒント](https://developers.cloudflare.com/durable-objects/reference/data-location/) にアジア太平洋地域を指定する。初回の生成位置に影響するが、東京への固定や遅延の上限を保証しない。試験の模擬上流と実際の上流で経路が異なる。
- [実行時間と受信メッセージ](https://developers.cloudflare.com/durable-objects/platform/pricing/) の課金を[費用](cost.md)に反映した。[計測指標](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/) の受信数は課金用の 20 対 1 の換算前である。接続自体の記録が切断後に現れる場合がある。

## OBS Studio

[フロントエンド API](https://docs.obsproject.com/reference-frontend-api) と [OBS 33.0.3 の実装](https://github.com/obsproject/obs-studio/blob/33.0.3/frontend/OBSStudioAPI.cpp) を照合した。シーンの列挙に `obs_frontend_get_scenes` を使う。リストを解放し、設定に UUID を残す。シーン一覧の変更時に再列挙する。配信の開始・終了、コレクションの切り替え、終了の各イベントで監視を更新する。

スタジオモードで `obs_frontend_set_current_scene` がプログラムの遷移を要求する。[トランジション処理](https://github.com/obsproject/obs-studio/blob/33.0.3/frontend/widgets/OBSBasic_Transitions.cpp) では遷移中の要求が拒否される場合がある。カットの一時指定には OBS 内部のシーン設定キー `transition` を使う。OBS のバージョンを変える際に再検証が必要である。

通信処理を Qt の別スレッドに置き、OBS の操作を UI スレッドに渡す。終了時に受信を中断する。グローバル音声の出力が映像の切り替え後も続く現象を専用 OBS で確認した。

## 配布形式

[倉庫くんの登録案内](https://soko-kun.a11v.dev/submit) と [Simple Mosaic Transition](https://github.com/AllegroMoltoV/simple-mosaic-transition) を参照した。Windows 用 ZIP、ルート CMake、日英名、掲載用 PNG と GIF を採用する。SVG は編集用に保持する。公開前にビルドの来歴証明、不変のリリース、公開リポジトリの保護設定、CI での実機相当の検証が必要である。
