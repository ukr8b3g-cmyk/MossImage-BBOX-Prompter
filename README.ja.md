# MOSS BBOX Prompter

[English](README.md) | **日本語** · **v2.2.1** · [Release](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/tag/v2.2.1)

**Canvas**で人物・物体・文字の枠を配置し、**Prompter**で枠ごとの文章を入力します。両方を**Export**につなぐと、MOSS-Image用のプロンプトを生成できます。

## v2.2.0の変更点

- **SnapRef**。同じ人物の画像1〜4枚を参照して生成できます。ポーズや構図は文章とCanvasで指定します。
- **外部LoRA**。標準の **Load LoRA (Model Only)** を枠ごとに接続できます。
- **画像解析の再試行**。解析に失敗した場合、ComfyUIの履歴からエラーを検出すると再解析できます。

## インストールとワークフロー

1. **ComfyUI-Manager → Install via Git URL** に [MOSS BBOX Prompterのリポジトリ](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter) を指定します。手動で入れる場合は `ComfyUI/custom_nodes/` で次を実行します。

   ```sh
   git clone https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter.git
   ```

2. **Power Lora Loader** 用に [rgthree-comfy](https://github.com/rgthree/rgthree-comfy) を入れます。SnapRefを使う場合は [SnapRefのソースZIP](https://github.com/ArcAnima/SnapRef/archive/refs/heads/main.zip) を展開し、`comfyui_nodes/snapref_moss/` フォルダーごと `ComfyUI/custom_nodes/` にコピーします。
3. 下の表どおりにモデルを配置し、ComfyUIを再起動してブラウザーを更新します。SnapRefは **ComfyUI 0.43.0以降**が必要です。このワークフローは **0.47.0** で確認済みです。

Gitで導入済みの場合は、拡張フォルダーで `git pull --ff-only` を実行し、ComfyUIを再起動してブラウザーを更新します。

| ワークフロー | ダウンロード | 用途 |
| --- | --- | --- |
| V2 SnapRef | [JSON](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/download/v2.2.1/MOSS_BBOX_V2_SnapRef.json) | 画像参照と枠ごとのプロンプト |
| V2 標準 | [JSON](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/download/v2.2.1/MOSS_BBOX_Canvas_V2.json) | 枠ごとのプロンプトと任意の画像解析 |
| V2 セット | [2本のワークフローと参照画像のZIP](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/download/v2.2.1/MOSS_BBOX_Canvas_V2.zip) | 展開後、`examples/` 内のJSONを開く |
| V1 テンプレート | [v1.0.11 Release](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/tag/v1.0.11) | 旧ワークフロー |

### 必要なモデル

配置先は `ComfyUI/` からの相対パスです。SnapRefワークフローには下のファイルを選択済みです。

| 種類 | ダウンロード | 配置先 |
| --- | --- | --- |
| MOSS-Image SFT INT8 | [moss_image_sft_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/diffusion_models/moss_image_sft_int8_convrot.safetensors) | `models/diffusion_models/MOSS-Image/` |
| テキストエンコーダー（CLIP） | [qwen3.5_9b_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/text_encoders/qwen3.5_9b_int8_convrot.safetensors) | `models/text_encoders/` |
| VAE | [full_encoder_small_decoder.safetensors](https://huggingface.co/black-forest-labs/FLUX.2-small-decoder/resolve/main/full_encoder_small_decoder.safetensors) | `models/vae/` |
| 8ステップ用LoRA | [8-steps-dmd2-lora.safetensors](https://huggingface.co/lodestones/Kromoss/resolve/main/8-steps-dmd2-lora.safetensors) | `models/loras/moss_image/` |
| SnapRefアダプター | [snapref_moss_v1_pre1.safetensors](https://huggingface.co/0ppxnhximxr/SnapRef-Moss-PRE1/resolve/main/snapref_moss_v1_pre1.safetensors) | `models/snapref_moss/` |

## SnapRefで画像参照

1. **MOSS_BBOX_V2_SnapRef.json** を開き、**Load Image** で参照画像を選びます。ZIPの同梱画像も使えます。
2. **New Subgraph** で **SnapRef** をONにします。カードの本文をそのまま使う場合は **Image analysis enable** をOFFにします。**Power Lora Loader** の8ステップ用LoRAは強度 **0.8** でONにして使います。
3. 人物枠を配置し、必要に応じてポーズ・構図・場面を入力して **Run** を押します。同じ人物の画像を増やす場合は **Load Image** を追加し、**SnapRef Moss (Advanced)** の `image_2`〜`image_4` に接続します。各画像の比重は `weight` で調整できます。

![New SubgraphでSnapRefをON、画像解析をOFFにし、下のローダーで8ステップ用LoRAを有効にした画面](docs/images/v22-snapref-controls.png)

SnapRefは生成全体に適用されます。**Image analysis enable** は、画像から作った説明文を **Analysis target** で指定した枠に書き込みます。両方のスイッチは初期値OFFです。**Invalid input** が出た場合は、該当ファイルの配置とドロップダウンの選択を確認してください。

## 枠ごとのLoRAとRun前の画像解析

**外部LoRA** · [RED・BLUE配線済みワークフローをダウンロード（JSON）](https://raw.githubusercontent.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/v2.2.1/examples/MOSS_BBOX_V2_RED_BLUE_External_LoRA.json)

JSONを開き、配線済みの2つの **Load LoRA (Model Only)** で手元のLoRAを選びます。**上段がRED用、下段がBLUE用**です。その上の **Power Lora Loader** は全体に効く高速化LoRA用です。DoRAは枠別LoRAでは未対応です。

![共通の高速化ローダーの下で、上段がRED・LoRA端子、下段がBLUE・LoRA端子につながっている例](docs/images/external-red-blue-lora.png)

**MOSS BBOX Canvas**の枠を右クリックすると、**LoRA設定**と**画像解析**を選べます。

![RED枠の右クリックメニューにあるLoRA設定と画像解析](docs/images/v21-box-actions.png)

- **LoRA設定**で、枠ごとにLoRAと強度を選びます。Prompterカードの**LoRA**ボタンからも開けます。設定は枠ごとに保存されます。V2テンプレートは**MOSS BBOX Regional LoRA**をサンプラーの前に配線済みです。既存のワークフローでは、このノードにCanvasの**framing_data**と生成用の**MODEL**をつなぎ、出力の**MODEL**をサンプラーへ渡します。LoRAの効果は枠ごとに制限されますが、生成画像では枠をまたいで特徴が影響し合う場合があります。
- **画像解析**は、参照画像と解析ノードをつないだワークフローで、人物・物体の枠から候補文を作ります。プレビューには参照画像の全体と解析範囲が表示されます。人物が枠からはみ出す場合は、**解析範囲 → 画像全体**を選び、**再解析**します。**適用**でその枠に候補文を保存できます。確認した文で生成する場合は、次のRunで**Image analysis enable**をOFFにしてください。

![選択した枠のLoRAファイルと強度](docs/images/v21-lora-settings.png)

![REDの参照画像全体と解析候補文、適用ボタン](docs/images/v21-full-image-analysis.png)

### Runに連動する自動解析

### 1. 画像と対象枠を選ぶ

生成サブグラフに、通常の生成設定と並んで**Image analysis enable・target・kind**があります。

![V2サブグラフ：解析スイッチ・対象枠・種別・モデル設定](docs/images/v2-analysis-panel.png)

| target — 入力先の枠 | kind — 解析する内容 |
| --- | --- |
| ![対象メニュー：Auto・RED・BLUE](docs/images/v2-target-menu.png) | ![種別メニュー：character・object](docs/images/v2-kind-menu.png) |
| **Auto**は最初に作成・保存された枠を使い、`Auto · RED`など対象色も表示します。入力先を固定する場合は枠を明示指定してください。 | 人物は**character**、物体は**object**。カードのTypeを変更する設定ではありません。 |

**Missing box／対象なし**は有効な入力先がない状態です。解析ONで実行するとエラーになるため、枠を作るか実在する枠を選び直してください。今回の解析範囲は**参照画像1枚・対象枠1つ**です。Autoが選んだ場合も含め、Text枠は解析対象外です。

### 2. ONで解析・生成

**Image analysis enable = true**にして、通常の**実行**を押します。解析文が指定カードへ自動保存され、その文章で画像生成します。コピー・貼り付けや専用の適用ボタンは不要です。

### 3. OFFで編集

**Image analysis enable = false**にすると本文は残り、**Manual**として編集できます。全く別の文章への変更も可能です。再実行すると、その保存済み本文で従来どおり生成します。

![ManualのREDカード：OFF後も解析文が残り、そのまま編集できる](docs/images/v2-manual-card.png)

**再びONで実行すると、手動編集した本文も新しい解析文で上書きされます。** ONへ切り替えるだけでは解析しません。編集文を使う間はOFFのままにし、Workflow全体を保存してください。

**v2.0.1の上書き保護** 画像・対象・本文・座標・Type・Switchの変更後に届く旧結果は保存しません。UndoやOFF→ONでも復活しません。実行中のジョブ自体は実行要求時の入力で完了します。GitHubから更新後、ComfyUIを通常再起動し、Ctrl+F5で反映してください。

<details>
<summary>ON／OFFの操作画面</summary>

**ON（true）**：実行すると参照画像を解析し、指定枠へ保存します。

![解析ON：true・Auto RED・character](docs/images/v2-analysis-on.png)

**OFF（false）**：参照画像を再解析せず、カードに保存された本文を使います。

![解析OFF：false。target・kindは保持される](docs/images/v2-analysis-off.png)

</details>

参照画像を文章化する機能で、画像を直接条件付けする機能ではありません。同一人物・正確な文字・完全再現は保証しません。OFFでも接続したLoad Imageには有効な画像が必要です。[解析設定・詳しい動作](docs/REFERENCE.ja.md#解析設定とシステムプロンプト)。

## 基本操作

| 操作 | 使い方 |
| --- | --- |
| 枠の編集 | 各カードを編集。Typeで人物・物体・文字を選び、Framing・Angle・Focusで描写を補います。Textで使わない設定は同じ位置で無効表示します。 |
| 背面の枠を選択 | Canvasの右クリックメニュー、またはAlt＋クリックで重なった枠を切り替えます。メニューから前面への移動もできます。 |
| 移動・複製・保護 | 複数選択、整列・等間隔配置、Altドラッグ複製、Lock。CanvasのUndo／Redoで戻せます。 |
| セリフ | 別のText枠へ描く文字だけを入力。用途・形状を選び、「文字・吹き出し」で色・方向・書体を設定します。😀で絵文字を挿入。Exportは`text_mode=literal`にします。 |
| 共通設定・名前 | 通常は実際の枠カードだけを表示。共通設定は必要なときに開き、カードの**⋯**から名前・Sharedを操作します。Sharedでの置換は内容を確認して実行します。 |
| 保存 | CanvasとPrompterを含むWorkflow全体を保存。枠ごとの本文・Type・スタイル・開閉・手動変更した入力欄サイズを保持します。 |

## 任意の接続

- **外部STRING**：文章処理・LLMノード → **MOSS BBOX Text Link.text**、Canvas.framing_data → Text Link.framing_dataを接続し、Boxを選択。Text Link.external_text → Prompter.external_textへ渡します。カードは外部文章の読み取り専用プレビューとなり、接続を外すと保存済みの手入力へ戻ります。[詳細](docs/REFERENCE.ja.md#外部テキスト任意のstring接続)。
- **Krea2エフェクト**：[Krea2 BBOX Prompter Suite](https://github.com/ukr8b3g-cmyk/Krea2-BBOX-Prompter)のBackground Effect／BBOX Prompt EffectをExportの後ろへ任意で追加できます。**Export.prompt_text → Effect.prompt_in → Effect.prompt_out → CLIP Text Encode.text**。2種類の連結も可能です。元のプロンプトを保持するため`prompt_out`を使います。[配線図](docs/REFERENCE.ja.md#krea2の背景エフェクトを追加する接続)。

[詳細ガイド・旧版の記録](docs/REFERENCE.ja.md) · [検証記録](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/blob/main/TEST_REPORT.md) · [不具合報告](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/issues)

V2のGPU動作はユーザー確認済みです。開発側のCPU・画面・保存復元・配布物の検証とは区別して検証記録に記載しています。GitHub ReleaseとRegistry公開は別工程です。

MIT License · Krea2 BBOX Prompter SuiteのUIを移植。帰属は[LICENSE](LICENSE)・[NOTICE.md](NOTICE.md)を参照してください。
