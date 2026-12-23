# 中継サーバーのデプロイ手順

試験用と本番用の設定を分ける。既存サービスの設定や名前空間を流用しない。対象アカウント、既存の同名 Worker の有無、共有枠を確認し、変更の承認を得てから実行する。ルートで依存をインストールした後、以下を PowerShell で実行する。

## PC受信機で電文を観測する

`node relay/observe.mjs <ログのパス>`でWolfxだけに接続する。生存通知と警報判定の結果を記録し、電文の全文を保存しない。ログのパスを固定する。HTTP 401、403、429を受けると末尾に`.blocked`を付けたファイルを作る。停止理由を調べ、原因の解消を確認してから運用者がこのファイルを取り除いて再起動する。

## PC受信機の試験

PC受信機と試験Workerを組み合わせる場合、専用の`relay/wrangler.home.jsonc`だけを使う。下記の模擬上流用設定と同じWorker名を使うため、既存のWorkerと名前空間がある場合に上書きしない。バインディングはHomeRelayだけとする。

Workerに別々の乱数から作った64桁の16進文字列をシークレットとして登録する。PC受信機には送信用の`FEED_TOKEN`とworkers.devのアカウント名部分を示す`WORKERS_SUBDOMAIN`を環境変数で渡す。試験端末には受信用の`TEST_TOKEN`だけを渡す。値をコマンドライン、設定ファイル、ログに残さない。

Node.js 24.14.0で依存を導入後、リポジトリのルートで`npm --prefix relay run home`を実行するとWolfxを使う。実電文を流す接続先に模擬通知を混ぜない。PC内だけで検証する場合、`npm --prefix relay test`で模擬上流とローカル中継を起動して自動で終了する。

試験終了時にPC受信機を停止する。作成したWorkerを同じ設定ファイルで削除し、Workerと名前空間が残っていないことを確認する。

## Linux受信機の準備

1. ログインできないシステムユーザーと同名のグループ `ses-relay` を作る。管理者だけが書き込める `/opt/ses-relay` に実行ファイルを配置し、グループに読み取りと実行を許可する。
2. ARM64用のNode.js 24.24.0を公式配布元のSHA-256と照合し、実行ファイルを `/opt/ses-relay/node` に置く。リポジトリの `relay` を基準に `receiver.mjs`、`linux/service.mjs`、`linux/publish.mjs` を同じ相対パスに配置する。ロックファイルと一致する本番依存だけを `node_modules` に導入する。
3. `linux/ses-relay.service` を検査する。本番の切替前に有効化しない。送信鍵をGitやログに残さず、管理者専用の `/etc/ses-relay/feed` からsystemdの `LoadCredential` で渡す。

## Linux受信機を模擬配信で試す

1. PCで試験用依存を導入し、`node tools/pi-simulator.mjs` を実行する。本番用の送信プロセスと試験用の送信プロセスを識別する。
2. Pi側のループバックの18787、18788、18789番を、SSHのリモート転送でPCのループバックの8787、8788、8790番にそれぞれ接続する。8790番はメモリ上の試験専用鍵を渡す。信頼できる試験端末だけで使う。
3. `linux/trial.mjs` を同じ相対パスに配置する。別名の試験ユニットで起動先を `trial.mjs` に変更し、`StateDirectory=ses-relay-trial` を指定する。`LoadCredential` を除き、`IPAddressDeny=any` と `IPAddressAllow=localhost` で宛先を制限する。
4. ローカル試験版のOBSで配信を始める。PCの `http://127.0.0.1:8789/` から訓練、切断、復旧、警報、続報を順に送り、監視状態、通知、受信映像を確認する。試験終了時に配信を止め、試験ユニットを停止して無効化し、SSH転送とシミュレーターを終了する。

## 送信元の切り替えと切り戻し

1. 現在の送信元の自動起動を無効化し、受信機を止める。子プロセスも終了し、中継への接続が残っていないことを確認する。
2. Windowsのログに対応する `.blocked` とLinuxの `/var/lib/ses-relay/receiver.log.blocked` を確認する。制限中の記録を切替先に引き継ぎ、運用者が制限解除を確認するまで両方を止める。記録の書き込み失敗、停止未確認、記録の不一致でも作業を止める。
3. 制限がない場合だけ切替先を起動し、中継への接続が1本であることを確認する。購読開始後に監視状態を確認し、送信元の自動起動を有効にする。元の端末に戻す場合も手順1から同じ確認を行う。中断中の警報は後から届かない。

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

観測専用プロセスと旧送信元を停止する。Workerのシークレット`FEED_TOKEN`と同じ送信鍵をLinux受信機の`/etc/ses-relay/feed`に配置する。値に暗号学的乱数32バイトを小文字の16進数で表した64文字を使う。上記の切り替え手順に従い、`ses-relay.service`で本番の`wss://eew.a11v.dev/feed`に接続する。模擬上流や試験用トークンを使わない。

通常版の設定でworkers.devとプレビューを無効にしている。本番ではCloudflareの独自ドメイン`eew.a11v.dev`をWorkerに関連付けている。初回構築時にWorkerのデプロイだけで独自ドメインを作成できない。DNSと経路の変更前に対象を確認し、承認を得る。

```powershell
npm --prefix relay run deploy
```

プラグインは独立して[ビルド](build.md)できる。本番用の構成にテスト電文の投入経路を追加しない。

## 運用時の監視と緊急停止

Cloudflareの[請求画面](https://developers.cloudflare.com/billing/manage/billable-usage/)で当期のWorkerリクエスト、CPU時間、DOの要求と実行時間、ストレージを確認する。アカウントの全サービスを合算し、[月間枠](cost.md)と照合する。集計が空欄なら未確定とする。[利用量通知](https://developers.cloudflare.com/notifications/notification-available/)の対象を契約画面で確認する。通知だけで課金を止めることはできない。

接続の急増や追加料金の見込みが生じたら、運営者が公開を止める。Worker内の回数制限でWorker自体への要求を止めることはできない。対象のホストだけを経路の手前で遮断し、ほかのサービスに影響しないことを確認する。

1. 稼働中の受信機の自動起動を無効にし、送信を止める。Linuxでses-relay.serviceの停止を確認する。Windowsに切り戻している場合、タスクの停止後に残る送信専用の子プロセスも照合して終了する。
2. 対象Workerの`FEED_TOKEN`を削除し、[DOの即時更新](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)を適用する。新規接続を拒否し、再初期化した中継が既存の接続を閉じる。設定の伝播中に古い接続が残る可能性がある。
3. 既存接続の終了、新規接続の拒否、利用量の推移を確認する。終了を確認できない間に経路を戻さない。
4. 原因を取り除いた後、新しい鍵をWorkerと受信機に設定する。旧鍵を復元しない。再初期化時に中継が既存の送信接続の鍵の指紋を照合し、一致しない接続を閉じる。
5. 旧鍵の拒否と新しい送信元の接続を確認し、接続制限を維持して公開を再開する。通常版OBSで監視中を確認する。
