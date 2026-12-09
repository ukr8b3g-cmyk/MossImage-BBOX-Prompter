# MOSS BBOX Prompter

**English** | [日本語](README.ja.md) · **v2.2.1** · [Release](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/tag/v2.2.1)

Place Character, Object and Text boxes in **Canvas**, write per-box prompts in **Prompter**, and send both to **Export** for MOSS-Image.

## What's new in v2.2.0

- **SnapRef** generates from 1–4 pictures of the same character. Set the pose and composition with the prompt and Canvas.
- **External LoRA** connects ComfyUI's **Load LoRA (Model Only)** to individual boxes.
- **Image analysis retry** becomes available again after a failed analysis is found in ComfyUI's history.

![Load Image and SnapRef Moss (Advanced) on the left, with the RED box on MOSS BBOX Canvas on the right](docs/images/v22-snapref-reference-inputs.png)

## Install and choose a workflow

1. In **ComfyUI-Manager → Install via Git URL**, use the [MOSS BBOX Prompter repository](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter). For a manual install, run this from `ComfyUI/custom_nodes/`.

   ```sh
   git clone https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter.git
   ```

2. Install [rgthree-comfy](https://github.com/rgthree/rgthree-comfy) for **Power Lora Loader**. For the SnapRef workflow, extract the [SnapRef source ZIP](https://github.com/ArcAnima/SnapRef/archive/refs/heads/main.zip) and copy the entire `comfyui_nodes/snapref_moss/` folder into `ComfyUI/custom_nodes/`.
3. Place the model files below. Restart ComfyUI and refresh the browser. SnapRef requires ComfyUI **0.43.0+**. This workflow was tested on **0.47.0**.

Already installed from Git? Run `git pull --ff-only` in the extension folder, then restart ComfyUI and refresh the browser.

| Workflow | Download | Use |
| --- | --- | --- |
| V2 SnapRef | [JSON](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/download/v2.2.1/MOSS_BBOX_V2_SnapRef.json) | Image reference and BBOX prompts. |
| V2 standard | [JSON](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/download/v2.2.1/MOSS_BBOX_Canvas_V2.json) | BBOX prompts with optional image-to-text analysis. |
| V2 bundle | [ZIP with both workflows and a reference image](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/download/v2.2.1/MOSS_BBOX_Canvas_V2.zip) | Extract the ZIP and open a JSON in `examples/`. |
| V1 template | [v1.0.11 release](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/releases/tag/v1.0.11) | Previous workflow. |

### Model files

Paths are relative to `ComfyUI/`. These are the files selected in the SnapRef workflow.

| Component | Download | Destination |
| --- | --- | --- |
| MOSS-Image SFT INT8 | [moss_image_sft_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/diffusion_models/moss_image_sft_int8_convrot.safetensors) | `models/diffusion_models/MOSS-Image/` |
| Text encoder (CLIP) | [qwen3.5_9b_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/text_encoders/qwen3.5_9b_int8_convrot.safetensors) | `models/text_encoders/` |
| VAE | [full_encoder_small_decoder.safetensors](https://huggingface.co/black-forest-labs/FLUX.2-small-decoder/resolve/main/full_encoder_small_decoder.safetensors) | `models/vae/` |
| 8-step LoRA | [8-steps-dmd2-lora.safetensors](https://huggingface.co/lodestones/Kromoss/resolve/main/8-steps-dmd2-lora.safetensors) | `models/loras/moss_image/` |
| SnapRef adapter | [snapref_moss_v1_pre1.safetensors](https://huggingface.co/0ppxnhximxr/SnapRef-Moss-PRE1/resolve/main/snapref_moss_v1_pre1.safetensors) | `models/snapref_moss/` |

## Generate with SnapRef

1. Open **MOSS_BBOX_V2_SnapRef.json** and select an image in **Load Image**. You can upload the image from the bundle or use your own.
2. In **New Subgraph**, turn **SnapRef** ON. Leave **Image analysis enable** OFF to keep your card text editable. In **Power Lora Loader**, keep the 8-step LoRA enabled at **0.8**.
3. Place the Character box and describe the pose, framing or scene if needed. Click **Run**. For additional views of the same character, connect **Load Image** nodes to **SnapRef Moss (Advanced)** inputs `image_2`–`image_4` and adjust each `weight` as needed.

![SnapRef ON in New Subgraph, image analysis OFF, and the 8-step LoRA enabled below](docs/images/v22-snapref-controls.png)

SnapRef guides the whole generation. **Image analysis enable** writes a description into the box selected by **Analysis target**. Both switches start OFF. If ComfyUI reports **Invalid input**, check the corresponding file and select it again in the dropdown.

## Per-box LoRA and image analysis before Run

**External LoRA** · [Download the wired RED/BLUE workflow (JSON)](https://raw.githubusercontent.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/v2.2.1/examples/MOSS_BBOX_V2_RED_BLUE_External_LoRA.json)

Open the JSON. In the two **Load LoRA (Model Only)** nodes, select your local LoRA for **RED in the upper loader** and **BLUE in the lower loader**. Both are already connected. The **Power Lora Loader** above them is for a shared acceleration LoRA. Per-box LoRA does not support DoRA.

![Two model-only loaders connected to RED · LoRA and BLUE · LoRA below the shared acceleration loader](docs/images/external-red-blue-lora.png)

Right-click a box in **MOSS BBOX Canvas** to open **LoRA settings** or **Analyze image**.

![RED box context menu with LoRA settings and Analyze image](docs/images/v21-box-actions.png)

- **LoRA settings** selects a model LoRA and strength for that box. You can also use the **LoRA** button on its Prompter card. The assignment is saved with the individual box. In the V2 template, **MOSS BBOX Regional LoRA** is wired before the sampler. For an existing workflow, connect Canvas **framing_data** and the incoming **MODEL** to that node, then send its **MODEL** to the sampler. LoRA influence is masked per box. Image features can still interact across regions.
- **Analyze image** opens a candidate prompt for a Character or Object box with a connected reference-image analysis setup. The preview shows the whole reference and outlines the active box crop. For a subject that extends past the box, choose **Analysis area → Full image** and **Reanalyze**. Select **Apply** to save the candidate to that box. Keep **Image analysis enable** OFF on the next Run to use the reviewed text.

![LoRA file and strength controls](docs/images/v21-lora-settings.png)

![RED's full reference image, candidate text and Apply button](docs/images/v21-full-image-analysis.png)

### Automatic analysis on Run

### 1. Choose an image and a box

The generation subgraph exposes **Image analysis enable**, **target** and **kind**, alongside the usual generation settings.

![V2 subgraph: analysis switch, target, kind and model settings](docs/images/v2-analysis-panel.png)

| target — destination box | kind — analysis subject |
| --- | --- |
| ![Target menu: Auto, RED and BLUE](docs/images/v2-target-menu.png) | ![Kind menu: character or object](docs/images/v2-kind-menu.png) |
| **Auto** uses the first created/stored box and displays its color, such as `Auto · RED`. Select a box explicitly to keep the destination fixed. | **character** describes a person; **object** describes an object. This does not change the card's Type. |

**Missing box** means there is no valid target. With analysis ON, running raises an error: create a box or select an existing one first. This version analyzes **one reference image and one box**. Text targets are excluded, including when Auto selects a Text box.

### 2. Turn ON and Run

Set **Image analysis enable = true**, then press the ordinary **Run** button. The analyzed text is saved automatically to the selected card and used for image generation. No copy/paste or separate Apply button is needed.

### 3. Turn OFF to edit

Set **Image analysis enable = false**. The text stays in the card, becomes **Manual**, and can be edited or replaced. Run again to generate from that saved text, as with ordinary prompting.

![Manual RED card: the analysis text remains editable after switching OFF](docs/images/v2-manual-card.png)

**Running again with analysis ON overwrites manual edits with the new analysis.** Switching ON alone does not analyze anything. Keep it OFF while using your edited wording; save the whole workflow to retain it.

**Safety in v2.0.1:** changing the image, target, body, coordinates, Type or Switch invalidates pending results; Undo or OFF→ON does not revive them. An in-flight job still finishes with its queued inputs. Update from GitHub, restart ComfyUI and press Ctrl+F5.

<details>
<summary>ON / OFF control screenshots</summary>

**ON (`true`)**: Run analyzes the image and saves the result to the selected target.

![Analysis ON: true, Auto RED, character](docs/images/v2-analysis-on.png)

**OFF (`false`)**: Run uses the saved card text; it does not reanalyze the image.

![Analysis OFF: false, with target and kind retained](docs/images/v2-analysis-off.png)

</details>

The reference is described as text; it is not direct image conditioning. Exact identity, lettering or reproduction is not guaranteed. Even while OFF, connected Load Image inputs must contain a valid image. [Analysis settings and detailed behavior](docs/REFERENCE.md#analysis-settings-and-system-prompt).

## Everyday controls

| Task | Operation |
| --- | --- |
| Edit a box | Use its card. Type selects Character / Object / Text; Framing, Angle and Focus add composition hints. Text keeps unused controls disabled. |
| Select a covered box | Use the Canvas right-click menu or Alt+click to cycle overlapping boxes. The menu also provides foreground ordering. |
| Move / copy / protect | Multi-select, align/distribute, Alt-drag to duplicate, and Lock. Canvas Undo/Redo restores edits. |
| Dialogue | Use a separate Text box for exact words. Set Usage/Shape; open Lettering / Bubbles for colors, direction and style. 😀 inserts emoji. Use Export `text_mode=literal`. |
| Shared settings / name | Normally only actual box cards appear. Open Shared defaults when needed; card **⋯** contains Name and Shared. Shared replacement previews the change and asks for confirmation. |
| Save | Save both Canvas and Prompter in the workflow. Per-box text, Type, styles, expansion and manual editor sizes are retained. |

## Optional connections

- **External STRING**: text-processing/LLM node → **MOSS BBOX Text Link.text**; Canvas.framing_data → Text Link.framing_data; select Box; Text Link.external_text → Prompter.external_text. The card previews external text read-only. Unlinking restores its saved manual text. [Details](docs/REFERENCE.md#external-text-optional-string-connections).
- **Krea2 effects**: [Krea2 BBOX Prompter Suite](https://github.com/ukr8b3g-cmyk/Krea2-BBOX-Prompter) optionally adds Background Effect / BBOX Prompt Effect after Export. Connect **Export.prompt_text → Effect.prompt_in → Effect.prompt_out → CLIP Text Encode.text**. Chain both effects if desired; use `prompt_out` to keep the original prompt. [Wiring guide](docs/REFERENCE.md#connecting-krea2-background-and-prompt-effects).

[Detailed guide and older-version notes](docs/REFERENCE.md) · [Validation](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/blob/main/TEST_REPORT.md) · [Issues](https://github.com/ukr8b3g-cmyk/MossImage-BBOX-Prompter/issues)

V2 GPU operation was confirmed by the user. CPU/UI, saved-state and packaging checks are recorded separately in the validation report. GitHub Releases and Registry publication are separate.

MIT License · UI adapted from Krea2 BBOX Prompter Suite. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
