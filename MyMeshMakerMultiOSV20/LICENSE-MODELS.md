# Model licenses

MyMeshMaker itself is MIT-licensed. The models it runs are not part of it;
they are downloaded on the user's computer under their own licenses.

| Model | License | Where |
|---|---|---|
| Stable Fast 3D | Stability AI Community License | https://huggingface.co/stabilityai/stable-fast-3d/blob/main/LICENSE.md |
| SPAR3D (Stable Point Aware 3D) | Stability AI Community License | https://huggingface.co/stabilityai/stable-point-aware-3d/blob/main/LICENSE.md |
| TripoSR | MIT | https://huggingface.co/stabilityai/TripoSR |
| TRELLIS (TRELLIS-image-large) | MIT | https://huggingface.co/microsoft/TRELLIS-image-large |
| TRELLIS.2 (TRELLIS.2-4B, quantised) | MIT | https://huggingface.co/microsoft/TRELLIS.2-4B |
| DINOv3 (image encoder of TRELLIS.2) | DINOv3 License | https://ai.meta.com/resources/models-and-libraries/dinov3-license/ |
| FLUX.2 klein 4B (pictures from words) | Apache-2.0 | https://huggingface.co/black-forest-labs/FLUX.2-klein-4B |
| Qwen3-4B (text encoder of FLUX.2 klein) | Apache-2.0 | https://huggingface.co/Qwen/Qwen3-4B |
| Depth Anything 3 Base (video and photos) | Apache-2.0 | https://huggingface.co/depth-anything/DA3-BASE |

Fetched with the models, by their own code:

| Component | Used by | License | Where |
|---|---|---|---|
| DINOv2 ViT-L/14 (with registers) | TRELLIS | Apache-2.0 | https://github.com/facebookresearch/dinov2 |
| FlexiCubes | TRELLIS | Apache-2.0 | https://github.com/MaxtirError/FlexiCubes |
| AlphaCLIP | SPAR3D | Apache-2.0 | https://github.com/SunzeY/AlphaCLIP |
| CLIP ViT-L/14@336px weights | SPAR3D | MIT | https://github.com/openai/CLIP |

## Stability AI Community License — summary (not legal advice)

Applies to Stable Fast 3D and SPAR3D.

- Free for research, non-commercial use, and commercial use by individuals or
  organisations with less than USD 1,000,000 annual revenue. Commercial users
  must register at https://stability.ai/community-license.
- Distributing the model or a product that uses it requires providing the
  license, keeping the notice "This Stability AI Model is licensed under the
  Stability AI Community License, Copyright © Stability AI Ltd. All Rights
  Reserved", and displaying "Powered by Stability AI" (the About dialog and
  NOTICE.md do this).
- The outputs may not be used to create or improve a foundational generative
  AI model.

Read the full text at the links above before any commercial use.

## MIT and Apache-2.0 (TripoSR, TRELLIS, TRELLIS.2, FLUX.2 klein, Qwen3, Depth Anything 3)

Free to use, change and distribute, commercially too, keeping the copyright
notice (NOTICE.md).

## DINOv3 License — summary (not legal advice)

Applies to the image encoder TRELLIS.2 uses.

- Free to use, change and distribute, commercially too, worldwide, except by
  persons or for uses under trade sanctions.
- Whoever passes the weights on, or a product with them, passes on the license.
- Not for military, weapons or espionage uses (see the license).

Read the full text at the links above.
