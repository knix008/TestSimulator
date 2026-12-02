# Package tts — read aloud / slide show narration

The user-guide text (Korean and English) is in `doc/UsersGuide.md` / `doc/UsersGuide.en.md`, chapter 20,
"신경망 음성으로 노트 읽어 주기(TTS)" / "Narration with a neural voice (TTS)". Technical notes: Architecture.md
§1 "Extension: tts".

## 한국어 요약

- **슬라이드 쇼 › 소리 내어 읽기(TTS)**: 발표자 노트 읽어 주기(`Ctrl+Alt+T`, 쇼에서 `T`, 일시 정지 `Shift+T`),
  읽어 주며 처음부터 쇼, 읽어 주는 슬라이드 쇼 녹화(실시간), 읽은 소리를 슬라이드 녹음으로 저장, 읽어 주는 동영상(TTS)…,
  소리 내어 읽기(TTS) 설정…
- **설정 › 읽기(TTS)**: 켜기, 엔진, 음성 모델, 화자(10명)·미리 듣기, 언어, 속도, 음량, 높낮이, 품질, 쉼, 읽을 내용,
  클릭마다 노트 한 문단, 노트 없는 슬라이드 시간, 자동 내려받기, 음성 모델 관리(내려받기·이어 받기·삭제·폴더 열기).
- 노트 창 도구 막대의 재생 단추 / **검토 › 이 슬라이드 노트 듣기**, 발표자 보기의 읽기 단추와 읽는 문장 강조, 읽기용 보기.

## English summary

- **Slide Show › Read Aloud (TTS)**: Narrate Notes (`Ctrl+Alt+T`, `T` in the show, `Shift+T` pause), Play from Start
  with Narration, Record Slide Show with Narration (Live), Save Narration to Slides, Movie with Narration (TTS)…,
  Read Aloud (TTS) Settings…
- **Settings › Read Aloud**: on / off, engine, voice model, speaker (10) with Preview, language, speed, volume, pitch,
  quality, pauses, what is read, one notes paragraph per click, time of slides without notes, automatic download, voice
  model manager (download / resume / delete / open folder).
- Play button on the notes bar / **Review › Play Notes of This Slide**, presenter-view narration buttons and sentence
  highlight, Reading View. **Review › Read Aloud** speaks with the Supertonic voice when it is installed (word highlight
  by time), else the system voices.
- The web full-screen show makes the page root full screen (not the show host), so the app menu, tooltips, toasts and
  dialogs stay above the show. Presenter End while recording saves the recording before the show closes.

## Runtime and licences

- Supertonic 3 INT8 (31 languages, 145.3 MB) and Supertonic 2 INT8 (ko/en/es/pt/fr, 96.4 MB) — the sherpa-onnx
  conversions on Hugging Face (`csukuangfj2/…`); weights © Supertone Inc., OpenRAIL-M; example code MIT.
- onnxruntime-web 1.31.1 (MIT, `src/vendor/onnxruntime-web/`, ~15 MB WASM) in a module worker, one thread (no
  cross-origin isolation needed) — identical in WebView2 and the web build; offline after the download.
- Models are downloaded on demand: desktop `<app data>/tts-models/<id>/` (Rust, Range resume, SHA-256 checked),
  web IndexedDB `msm-tts`. Without a model: system voices (speechSynthesis) with a notice; recordings and movies need
  the neural model (system voices cannot be captured).

## Tests

- `tests/unit/tts.test.mjs` (14; `MSM_TTS_REAL=1` [+ `MSM_TTS_DIR`] adds the real-model smoke test),
  `tests/e2e/tts.suite.mjs` (15, stub synthesizer + local fake model server), Rust `src-tauri` `tts::tests` (3).
