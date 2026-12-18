# 中継サーバーのデプロイ手順

試験用と本番用の設定を分ける。既存サービスの設定や名前空間を流用しない。対象アカウント、既存の同名 Worker の有無、共有枠を確認し、変更の承認を得てから実行する。ルートで依存をインストールした後、以下を PowerShell で実行する。

## PC受信機で電文を観測する

`node relay/observe.mjs <ログのパス>`でWolfxだけに接続する。生存通知と警報判定の結果を記録し、電文の全文を保存しない。ログのパスを固定する。HTTP 401、403、429を受けると末尾に`.blocked`を付けたファイルを作る。停止理由を調べ、原因の解消を確認してから運用者がこのファイルを取り除いて再起動する。

## PC受信機の試験

PC受信機と試験Workerを組み合わせる場合、専用の`relay/wrangler.home.jsonc`だけを使う。下記の模擬上流用設定と同じWorker名を使うため、既存のWorkerと名前空間がある場合に上書きしない。バインディングはHomeRelayだけとする。

Workerに別々の乱数から作った64桁の16進文字列をシークレットとして登録する。PC受信機には送信用の`FEED_TOKEN`とworkers.devのアカウント名部分を示す`WORKERS_SUBDOMAIN`を環境変数で渡す。試験端末には受信用の`TEST_TOKEN`だけを渡す。値をコマンドライン、設定ファイル、ログに残さない。

Node.js 24.14.0で依存を導入後、リポジトリのルートで`npm --prefix relay run home`を実行するとWolfxを使う。実電文を流す接続先に模擬通知を混ぜない。PC内だけで検証する場合、`npm --prefix relay test`で模擬上流とローカル中継を起動して自動で終了する。

試験終了時にPC受信機を停止する。作成したWorkerを同じ設定ファイルで削除し、Workerと名前空間が残っていないことを確認する。

## 模擬上流と本番候補のアップロード前の検査

```powershell
npm --prefix relay run check
npm --prefix relay test
relay/node_modules/.bin/wrangler.cmd deploy --config relay/wrangler.test.jsonc --dry-run
relay/node_modules/.bin/wrangler.cmd deploy --config relay/wrangler.jsonc --dry-run
```

試験用のバインディングは TestRelay と MockSource、本番用は Relay だけである。構成が一致しない場合に作業を中止する。

## 試験用の作成と撤去

1. 試験用の構成をデプロイする。認証用の値がない間、Worker は 403 を返す。
2. PowerShell 7 のプロセス内でランダムな値を用意し、標準入力から試験専用のシークレットを登録する。下記の `<subdomain>` を作成した Worker のサブドメインに置き換える。
3. 試験クライアントで予定時刻の警報、監視不可、復旧を確認する。復旧後に別の端末から試験用の構成を即時反映で再デプロイし、クライアントの切断と再接続を記録する。
4. 試験終了後に作成した Worker と専用の 2 名前空間を照合し、試験用 Worker を削除する。専用の名前空間が残っていないことを確認する。

```powershell
relay/node_modules/.bin/wrangler.cmd deploy --config relay/wrangler.test.jsonc
$env:TEST_TOKEN = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:TEST_TOKEN | relay/node_modules/.bin/wrangler.cmd secret put TEST_TOKEN --config relay/wrangler.test.jsonc
$time = [DateTime]::UtcNow.AddMinutes(17).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
relay/node_modules/.bin/wrangler.cmd deploy --config relay/wrangler.test.jsonc --var "MOCK_AT:$time" --durable-objects-code-update-mode immediate
node tools/cloud-test.mjs "wss://simple-emergency-switch-test.<subdomain>.workers.dev/ws"
Remove-Item Env:TEST_TOKEN
```

MOCK_AT に未来の UTC 時刻を指定すると、その時刻に 1 件を送って上流を閉じる。未指定または過去の時刻なら、接続から 16 分後に送る。実際の接続開始から発表までの時間をログで確認する。途中で接続が切れた場合、連続接続の記録と再接続後の受信を区別する。

次のコマンドで試験用のコードを再デプロイする。シークレットを変更せず、予定時刻の指定を外す。

```powershell
relay/node_modules/.bin/wrangler.cmd deploy --config relay/wrangler.test.jsonc --durable-objects-code-update-mode immediate
```

撤去用のコマンドは次のとおり。対象名が異なる場合に実行しない。

```powershell
relay/node_modules/.bin/wrangler.cmd delete simple-emergency-switch-test --config relay/wrangler.test.jsonc
```

## 本番用の構成

観測専用プロセスを停止し、WorkerのシークレットとPCのプロセス環境変数に同じ送信用の`FEED_TOKEN`を設定する。値に暗号学的乱数32バイトを小文字の16進数で表した64文字を使う。`node relay/observe.mjs <ログのパス> --publish`で本番の`wss://eew.a11v.dev/feed`に接続する。模擬上流や試験用トークンを使わない。

通常版の設定でworkers.devとプレビューを無効にしている。本番ではCloudflareの独自ドメイン`eew.a11v.dev`をWorkerに関連付けている。初回構築時にWorkerのデプロイだけで独自ドメインを作成できない。DNSと経路の変更前に対象を確認し、承認を得る。

```powershell
npm --prefix relay run deploy
```

プラグインは独立して[ビルド](build.md)できる。本番用の構成にテスト電文の投入経路を追加しない。

## 運用時の監視と緊急停止

Cloudflareの[請求画面](https://developers.cloudflare.com/billing/manage/billable-usage/)で当期のWorkerリクエスト、CPU時間、DOの要求と実行時間、ストレージを確認する。アカウントの全サービスを合算し、[月間枠](cost.md)と照合する。集計が空欄なら未確定とする。[利用量通知](https://developers.cloudflare.com/notifications/notification-available/)の対象を契約画面で確認する。通知だけで課金を止めることはできない。

接続の急増や追加料金の見込みが生じたら、運営者が公開を止める。Worker内の回数制限でWorker自体への要求を止めることはできない。対象のホストだけを経路の手前で遮断し、ほかのサービスに影響しないことを確認する。

1. 自宅PCの送信を止め、ログオン時の再起動も止める。タスクの停止後にNode.jsの子プロセスが残る場合がある。実行コマンドとログのパスを照合し、対象の送信プロセスだけを終了する。送信資格の漏えい時にPCの停止だけで対処しない。
2. 対象Workerの`FEED_TOKEN`を削除し、[DOの即時更新](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)を適用する。新規接続を拒否し、再初期化した中継が既存の接続を閉じる。設定の伝播中に古い接続が残る可能性がある。
3. 既存接続の終了、新規接続の拒否、利用量の推移を確認する。終了を確認できない間に経路を戻さない。
4. 原因を取り除いた後、新しい鍵をWorkerと自宅PCに設定する。旧鍵を復元しない。再初期化時に中継が既存の送信接続の鍵の指紋を照合し、一致しない接続を閉じる。
5. 旧鍵の拒否と新しい送信元の接続を確認し、接続制限を維持して公開を再開する。通常版OBSで監視中を確認する。
