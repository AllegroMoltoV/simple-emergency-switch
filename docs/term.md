# 画面の用語

製品名は Simple Emergency Switch。掲載名には「シンプル緊急シーン切り替え」を併記する。日本語と英語で同じ機能に同じキーを使う。

| キー | 日本語 | English | 意味 |
|---|---|---|---|
| Enable | 有効にする | Enable | 配信中の自動切り替えを許可する。 |
| Target | 切り替え先シーン | Target scene | 警報の受信時に配信に出す既存のシーン。 |
| Choose | シーンを選択 | Select a scene | 切り替え先シーンが未設定。 |
| Test | 切り替えをテスト | Test switch | 警報を送らず、実際に映像を切り替える操作。 |
| Connection | 中継サーバーとの接続 | Relay connection | OBS と中継サーバー間の通信状況。 |
| Offline | 未接続 | Disconnected | 通信開始前、または接続を失った状態。 |
| Connecting | 接続中 | Connecting | 中継サーバーからの最初の状態通知を待っている。 |
| Connected | 接続済み | Connected | 中継サーバーの状態通知を受け取った。 |
| Monitoring | 警報の監視状態 | Warning monitoring | 自動切り替えに必要な設定と通信の状態。 |
| Ready | 監視中 | Monitoring | 切り替え先シーンがあり、中継サーバーが警報を受信できる状態を通知した。警報の到達を保証しない。 |
| Unavailable | 監視不可 | Unavailable | 配信中に機能を有効にしているが、必要な設定、接続、生存通知のいずれかが欠けている。 |
| Stopped | 停止中 | Stopped | 配信していない、または機能を無効にしている。 |
| Failed | 切り替えを確認できませんでした。 | Could not confirm the switch. | 期限内に切り替え先シーンの出力を確認できなかった。 |

プログラム (Program) は視聴者へ送る映像を指す。スタジオモードで編集するプレビュー (Preview) と区別する。グローバル音声デバイス (Global audio devices) はシーンをまたいで音声を出す。警報 (Warning) は気象庁の緊急地震速報のうち警報を指す。

## 設定画面の注意書き

| キー | 日本語 | English |
|---|---|---|
| Note | テストでも実際の配信映像が切り替わります。元のシーンに自動で戻りません。グローバル音声デバイスの音声が残る場合があります。録画で音声を確認してください。 | Testing also switches your live output. Switch back manually. Global audio devices may still be audible. Check the audio in a recording. |
| Limit | 速報の受信、切り替え、スマートフォンの警報音より早い動作を保証しません。 | Receiving warnings, switching scenes and switching before your phone alarm are not guaranteed. |


## 自動切り替えの通知

以下に日英の言語ファイルから表示文を引用する。`%1`にはシーン名または日本時間の発表時刻を入れる。情報提供元の表示名を日英ともにWolfxとする。

| キー | 日本語 | English |
|---|---|---|
| Warning | `緊急地震速報（警報）を受信しました` | Earthquake Early Warning received |
| MockWarning | 【テスト】模擬警報を受信しました | [Test] Simulated warning received |
| Switched | Simple Emergency Switchで事前に設定したシーン「%1」に切り替えました。 | Simple Emergency Switch switched to your configured scene “%1”. |
| Already | Simple Emergency Switchで事前に設定したシーン「%1」をすでに配信中です。 | Your configured scene “%1” is already live in Simple Emergency Switch. |
| Issued | `発表時刻　%1（日本時間）` | Issued at %1 JST |
| Provider | 情報提供 | Provided by |
| History | 気象庁の緊急地震速報の発表状況を確認する | View warning history at the Japan Meteorological Agency |
| Close | 閉じる | Close |

## ローカル試験用の操作画面

| 表示 | 意味 |
|---|---|
| 配信待ち | ローカル中継に試験端末が接続していない。 |
| 送信できます | 模擬電文を送信できる。OBSの出力結果を示す表示ではない。 |
| 中継への接続台数 | ローカル中継に接続中の受信端末数。 |
| 生存通知 | 接続直後と約1分ごとに模擬上流が送る信号。 |
| 警報 | 新しい地震IDで模擬警報を送る。 |
| 続報 | 直前の警報の地震IDを使い、情報番号を増やす。 |
| 予報 | 警報に至っていない模擬電文を送る。 |
| 取消 | 直前の警報を取り消す模擬電文を送る。 |
| 訓練 | 訓練の印がある模擬警報を送る。 |
| 通信切断・通信復旧 | 模擬上流への接続を切って再接続を拒否する。復旧操作で再接続を許可する。 |
| 生存通知停止・生存通知再開 | 通信を維持して生存通知を止める。再開操作で生存通知を送る。 |
| 操作履歴 | 模擬電文と障害操作の直近20件。 |
