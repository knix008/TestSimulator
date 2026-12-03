# samplesdir — 예제 폴더 / The samples folder

## 예제 파일 / Sample files

**한국어** — 예제 프레젠테이션 40종은 프로젝트 루트의 `samples/` 폴더에 실제 파일로 들어 있습니다. 예제마다
한국어·영어 `.spch` 두 개(`<id>.ko.spch`, `<id>.en.spch`), 첫 슬라이드 미리보기 그림 `thumbs/<id>.<ko|en>.png`, 그리고 목록
`index.json`(범주, 한/영 제목·설명, 크기, 슬라이드 수, 파일 이름)이 있습니다. 시작 화면의 **예제** 카드와 **도움말 › 예제
프레젠테이션** 창은 이 목록과 그림을 보여 주고, 예제를 누르면 지금 언어의 파일을 **제목 없는 사본** 으로 새 탭에 엽니다
(예제 파일은 바뀌지 않고, 저장하면 저장할 곳을 묻습니다). 설치본은 이 폴더를 프로그램 안에 포함하고, 웹 판은 `/samples` 로 읽습니다.

**English** — The 40 sample presentations are real files in the `samples/` folder at the project root: two `.spch` files per
sample (`<id>.ko.spch`, `<id>.en.spch`), a first-slide thumbnail `thumbs/<id>.<ko|en>.png` and the list `index.json`
(category, Korean / English titles and descriptions, size, slide count, file names). The start page's **Samples** card and
**Help › Sample Presentations** show this list and the pictures; clicking a sample opens the file in the current language as an
**untitled copy** in a new tab (the sample file never changes; Save asks where). The installed program carries the folder
inside the program; the web version reads it from `/samples`.

## 예제 다시 만들기 / Rebuilding the samples

**한국어** — `npm run samples` 가 `src/js/content/samples.js` 의 생성기로 모든 예제를 두 언어로 만들어 저장(Save 와 같은 wasm 코어
묶기)하고 미리보기 그림을 헤드리스 브라우저로 찍어 `samples/` 를 다시 씁니다(`npm run samples -- smp-a smp-b` 는 그 예제만).
생성기를 고친 뒤에는 이 명령을 실행해야 하며, 단위 테스트가 파일이 생성기와 어긋나면 알려 줍니다.

**English** — `npm run samples` builds every sample in both languages with the generators in `src/js/content/samples.js`,
packs them as Save does (the wasm core) and takes the thumbnails in a headless browser, rewriting `samples/`
(`npm run samples -- smp-a smp-b` for just those). Run it after changing a generator; the unit tests say when the files no
longer match the generators.
