//! Every word on screen, in both languages.

use crate::files::FileError;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::LazyLock;

/// (key, Korean, English)
pub const WORDS: &[(&str, &str, &str)] = &[
  ("back", "뒤로", "Back"),
  ("forward", "앞으로", "Forward"),
  ("up", "상위 폴더", "Up"),
  ("refresh", "새로 고침", "Refresh"),
  ("sidebar", "사이드바", "Sidebar"),
  ("newTab", "새 탭", "New tab"),
  ("closeTab", "탭 닫기", "Close tab"),
  ("tabsLeft", "왼쪽 탭 보기", "Tabs to the left"),
  ("tabsRight", "오른쪽 탭 보기", "Tabs to the right"),
  ("view", "보기 방식", "View"),
  ("viewHuge", "아주 큰 아이콘", "Extra large icons"),
  ("viewLarge", "큰 아이콘", "Large icons"),
  ("viewMedium", "보통 아이콘", "Medium icons"),
  ("viewSmall", "작은 아이콘", "Small icons"),
  ("viewList", "목록", "List"),
  ("viewDetails", "자세히", "Details"),
  ("viewTiles", "타일", "Tiles"),
  ("viewContent", "내용", "Content"),
  ("compact", "간단히 보기", "Compact view"),
  ("checkboxes", "항목 확인란", "Item check boxes"),
  ("iconSize", "아이콘 크기", "Icon size"),
  ("smallerIcons", "아이콘 작게", "Smaller icons"),
  ("largerIcons", "아이콘 크게", "Larger icons"),
  ("settings", "설정", "Settings"),
  ("about", "프로그램 정보", "About"),
  ("menu", "메뉴", "Menu"),
  ("minimize", "최소화", "Minimize"),
  ("maximize", "최대화", "Maximize"),
  ("restore", "이전 크기로", "Restore"),
  ("close", "닫기", "Close"),
  ("resize", "크기 조절", "Resize"),
  ("address", "주소 편집", "Edit address"),
  ("search", "검색", "Search"),
  ("searchHere", "이 폴더에서 검색", "Search this folder"),
  ("searchAll", "모든 디스크에서 검색", "Search all disks"),
  ("scopeHere", "검색 범위: 이 폴더 (누르면 모든 디스크)", "Scope: this folder (press for all disks)"),
  ("scopeAll", "검색 범위: 모든 디스크 (누르면 이 폴더)", "Scope: all disks (press for this folder)"),
  ("clearSearch", "검색 지우기", "Clear search"),
  ("name", "이름", "Name"),
  ("modified", "수정한 날짜", "Modified"),
  ("kind", "종류", "Type"),
  ("size", "크기", "Size"),
  ("folder", "위치", "Location"),
  ("relevance", "관련도순", "Best match first"),
  ("favorites", "즐겨찾기", "Favorites"),
  ("places", "바로 가기", "Places"),
  ("drives", "드라이브", "Drives"),
  ("home", "홈", "Home"),
  ("desktop", "바탕 화면", "Desktop"),
  ("downloads", "다운로드", "Downloads"),
  ("documents", "문서", "Documents"),
  ("pictures", "사진", "Pictures"),
  ("music", "음악", "Music"),
  ("videos", "동영상", "Videos"),
  ("driveFixed", "로컬 디스크", "Local Disk"),
  ("driveRemovable", "이동식 디스크", "Removable Disk"),
  ("driveNetwork", "네트워크 드라이브", "Network Drive"),
  ("driveOptical", "광학 드라이브", "Optical Drive"),
  ("driveSpace", "{used} 사용됨, 전체 {total} 중 {free} 남음", "{used} used, {free} free of {total}"),
  ("items", "항목 {n}개", "{n} items"),
  ("items1", "항목 1개", "1 item"),
  ("chosen", "{n}개 선택", "{n} selected"),
  ("concealed", "숨김 {n}개", "{n} hidden"),
  ("free", "{size} 남음", "{size} free"),
  ("found", "{n}개 찾음", "{n} found"),
  ("foundMost", "{n}개 찾음, 앞의 {shown}개 표시", "{n} found, first {shown} shown"),
  ("searching", "검색 중… {n}개", "Searching… {n}"),
  ("indexing", "인덱스 만드는 중 {n}개", "Indexing {n} names"),
  ("emptyFolder", "빈 폴더입니다", "This folder is empty"),
  ("noHits", "찾은 항목이 없습니다", "Nothing found"),
  ("loading", "읽는 중…", "Reading…"),
  ("open", "열기", "Open"),
  ("openTab", "새 탭에서 열기", "Open in new tab"),
  ("openWindow", "새 창에서 열기", "Open in new window"),
  ("openWith", "연결 프로그램…", "Open with…"),
  ("goTo", "있는 폴더로 이동", "Go to its folder"),
  ("reveal", "시스템 탐색기에서 보기", "Show in system file manager"),
  ("terminal", "여기서 터미널 열기", "Open terminal here"),
  ("cut", "잘라내기", "Cut"),
  ("copy", "복사", "Copy"),
  ("paste", "붙여넣기", "Paste"),
  ("rename", "이름 바꾸기", "Rename"),
  ("remove", "삭제", "Delete"),
  ("copyPath", "경로 복사", "Copy path"),
  ("addFavorite", "즐겨찾기에 추가", "Add to favorites"),
  ("dropFavorite", "즐겨찾기에서 제거", "Remove from favorites"),
  ("properties", "속성", "Properties"),
  ("newFolder", "새 폴더", "New folder"),
  ("newFile", "새 텍스트 파일", "New text file"),
  ("selectAll", "모두 선택", "Select all"),
  ("undo", "실행 취소", "Undo"),
  ("redo", "다시 실행", "Redo"),
  ("showHidden", "숨김 항목 표시", "Show hidden items"),
  ("copyHere", "여기로 복사", "Copy here"),
  ("moveHere", "여기로 이동", "Move here"),
  ("cancel", "취소", "Cancel"),
  ("showWindows", "창 보이기", "Show windows"),
  ("hideWindows", "창 숨기기", "Hide windows"),
  ("newWindow", "새 창", "New window"),
  ("exit", "종료", "Exit"),
  ("newFolderName", "새 폴더", "New folder"),
  ("newFileName", "새 텍스트 파일.txt", "New text file.txt"),
  ("copying", "복사 중", "Copying"),
  ("moving", "이동 중", "Moving"),
  ("deleting", "삭제 중", "Deleting"),
  ("undoing", "되돌리는 중", "Undoing"),
  ("redoing", "다시 실행하는 중", "Redoing"),
  ("copied", "{n}개 복사했습니다", "Copied {n}"),
  ("moved", "{n}개 이동했습니다", "Moved {n}"),
  ("trashed", "{n}개를 휴지통으로 보냈습니다", "Moved {n} to the trash"),
  ("deleted", "{n}개를 삭제했습니다", "Deleted {n}"),
  ("undone", "되돌렸습니다", "Undone"),
  ("redone", "다시 실행했습니다", "Done again"),
  ("onClipboard", "클립보드에 {n}개", "{n} on the clipboard"),
  ("pathCopied", "경로를 복사했습니다", "Path copied"),
  ("nothingToPaste", "클립보드에 파일이 없습니다", "No files on the clipboard"),
  ("cancelled", "취소했습니다", "Cancelled"),
  ("tooManyWindows", "창을 더 열 수 없습니다", "No more windows can be opened"),
  ("dragging", "{n}개 항목", "{n} items"),
  ("ok", "확인", "OK"),
  ("defaults", "기본값", "Defaults"),
  ("yes", "예", "Yes"),
  ("confirm", "확인", "Confirm"),
  ("message", "알림", "Notice"),
  ("askTrash", "{name}을(를) 휴지통으로 보낼까요?", "Move {name} to the trash?"),
  ("askTrashMany", "선택한 {n}개 항목을 휴지통으로 보낼까요?", "Move the {n} selected items to the trash?"),
  ("askDelete", "{name}을(를) 완전히 삭제할까요? 되돌릴 수 없습니다.", "Delete {name} for good? This cannot be undone."),
  ("askDeleteMany", "선택한 {n}개 항목을 완전히 삭제할까요? 되돌릴 수 없습니다.", "Delete the {n} selected items for good? This cannot be undone."),
  ("noTrashHere", "이 위치에는 휴지통이 없습니다.", "This location has no trash."),
  ("trashButton", "휴지통으로", "Move to trash"),
  ("deleteButton", "완전히 삭제", "Delete for good"),
  ("conflict", "같은 이름이 있습니다", "Name already in use"),
  ("conflictText", "{dest}에 같은 이름의 항목이 {n}개 있습니다.", "{n} of these names are already in {dest}."),
  ("conflictText1", "{dest}에 {name}이(가) 이미 있습니다.", "{dest} already has {name}."),
  ("replace", "바꾸기", "Replace"),
  ("replaceHint", "있던 파일을 새 파일로 덮어씁니다. 폴더는 합칩니다.", "Overwrites existing files. Folders are merged."),
  ("keepBoth", "둘 다 두기", "Keep both"),
  ("keepBothHint", "새 항목에 번호를 붙입니다.", "Adds a number to the new items."),
  ("skip", "건너뛰기", "Skip"),
  ("skipHint", "있던 것을 그대로 둡니다.", "Leaves the existing items as they are."),
  ("someFailed", "{n}개 항목을 처리하지 못했습니다.", "{n} items could not be processed."),
  ("general", "일반", "General"),
  ("look", "모양", "Look"),
  ("files", "파일", "Files"),
  ("searchTab", "검색", "Search"),
  ("language", "언어", "Language"),
  ("startAtLogin", "시스템 시작 시 자동 실행", "Start with the system"),
  ("startHidden", "자동 실행 때 트레이에만 두기", "Stay in the tray when started with the system"),
  ("layer", "창 위치", "Window layer"),
  ("layerNormal", "보통", "Normal"),
  ("layerTop", "항상 위", "Always on top"),
  ("layerBottom", "항상 아래", "Always at the bottom"),
  ("startFolder", "새 탭 폴더", "New tab folder"),
  ("choose", "선택…", "Choose…"),
  ("clear", "지우기", "Clear"),
  ("theme", "테마", "Theme"),
  ("light", "밝은 테마", "Light"),
  ("dark", "어두운 테마", "Dark"),
  ("custom", "사용자 정의", "Custom"),
  ("background", "배경", "Background"),
  ("text", "글자", "Text"),
  ("accent", "강조", "Accent"),
  ("transparency", "배경 투명도", "Transparency"),
  ("wallpaper", "배경 그림", "Background picture"),
  ("none", "없음", "None"),
  ("chosenPicture", "사용 중", "In use"),
  ("wallpaperOpacity", "그림 진하기", "Picture strength"),
  ("fontSize", "글자 크기", "Text size"),
  ("showExtensions", "파일 확장자 표시", "Show file extensions"),
  ("foldersFirst", "폴더를 먼저 표시", "Folders first"),
  ("singleClick", "한 번 클릭으로 열기", "Open with a single click"),
  ("confirmTrash", "휴지통으로 보내기 전에 묻기", "Ask before moving to the trash"),
  ("index", "빠른 검색 인덱스 사용", "Keep a search index"),
  ("indexNote", "로컬 디스크의 파일 이름을 목록으로 만들어 두고 바로 찾습니다. 파일이 생기거나 지워지면 자동으로 반영되고, 이름 목록은 이 컴퓨터에만 저장됩니다. 끄면 목록을 지우고 폴더를 하나씩 읽어 찾습니다.", "Keeps a list of the file names on local disks and finds them at once. New and deleted files are followed automatically, and the list is stored only on this computer. When off, the list is deleted and folders are read one by one."),
  ("rebuild", "다시 만들기", "Rebuild"),
  ("indexNames", "{n}개", "{n} names"),
  ("indexOff", "사용 안 함", "Off"),
  ("state-loading", "불러오는 중", "Loading"),
  ("state-building", "만드는 중", "Building"),
  ("state-checking", "확인 중", "Checking"),
  ("state-ready", "준비됨", "Ready"),
  ("state-away", "연결 안 됨", "Not connected"),
  ("description", "바탕 화면에 두고 쓰는 위젯형 파일 탐색기입니다.", "A file explorer that lives on the desktop as a widget."),
  ("version", "버전", "Version"),
  ("developer", "개발", "Developer"),
  ("configFolder", "설정 폴더", "Settings folder"),
  ("openFolder", "폴더 열기", "Open folder"),
  ("location", "위치", "Location"),
  ("contents", "내용", "Contents"),
  ("contentsText", "파일 {files}개, 폴더 {folders}개", "{files} files, {folders} folders"),
  ("created", "만든 날짜", "Created"),
  ("accessed", "읽은 날짜", "Accessed"),
  ("attributes", "특성", "Attributes"),
  ("readOnly", "읽기 전용", "Read-only"),
  ("hidden", "숨김", "Hidden"),
  ("linkTo", "연결 대상", "Link to"),
  ("mode", "권한", "Permissions"),
  ("manyItems", "{n}개 항목", "{n} items"),
  ("bytes", "바이트", "bytes"),
  ("kind-folder", "폴더", "Folder"),
  ("kind-image", "그림", "Image"),
  ("kind-video", "동영상", "Video"),
  ("kind-audio", "음악", "Audio"),
  ("kind-archive", "압축 파일", "Archive"),
  ("kind-pdf", "문서", "Document"),
  ("kind-document", "문서", "Document"),
  ("kind-sheet", "표 문서", "Spreadsheet"),
  ("kind-slides", "발표 자료", "Presentation"),
  ("kind-text", "텍스트", "Text"),
  ("kind-code", "코드", "Code"),
  ("kind-program", "프로그램", "Program"),
  ("kind-script", "스크립트", "Script"),
  ("kind-font", "글꼴", "Font"),
  ("kind-shortcut", "바로 가기", "Shortcut"),
  ("kind-file", "파일", "File"),
  ("error-notFound", "찾을 수 없습니다", "Not found"),
  ("error-denied", "접근 권한이 없습니다", "Access denied"),
  ("error-exists", "같은 이름이 이미 있습니다", "That name is already in use"),
  ("error-noSpace", "디스크 공간이 부족합니다", "Not enough disk space"),
  ("error-notEmpty", "폴더가 비어 있지 않습니다", "The folder is not empty"),
  ("error-notFolder", "폴더가 아닙니다", "Not a folder"),
  ("error-badName", "쓸 수 없는 이름입니다", "That name cannot be used"),
  ("error-busy", "다른 프로그램이 사용 중입니다", "In use by another program"),
  ("error-readOnly", "읽기 전용입니다", "Read-only"),
  ("error-gone", "장치가 연결되어 있지 않습니다", "The device is not connected"),
  ("error-other", "작업을 마치지 못했습니다", "The operation failed"),
  ("error-root", "드라이브 자체에는 할 수 없는 작업입니다", "Not possible on a whole drive"),
  ("error-intoItself", "폴더를 자기 안으로 옮길 수 없습니다", "A folder cannot go inside itself"),
  ("error-cancelled", "취소했습니다", "Cancelled"),
  ("error-trash", "휴지통으로 보내지 못했습니다", "Could not move to the trash"),
  ("error-noTrash", "이 위치에는 휴지통이 없습니다", "This location has no trash"),
  ("error-notInTrash", "휴지통에 더 이상 없습니다", "No longer in the trash"),
  ("error-clipboard", "클립보드를 사용할 수 없습니다", "The clipboard is not available"),
  ("error-autostart", "자동 실행 설정을 바꾸지 못했습니다", "The start entry could not be changed"),
  ("error-badPicture", "그림을 읽지 못했습니다", "The picture could not be read"),
];

static LANGUAGE: AtomicUsize = AtomicUsize::new(1);
static TABLE: LazyLock<HashMap<&str, [&str; 2]>> = LazyLock::new(|| WORDS.iter().map(|(key, ko, en)| (*key, [*ko, *en])).collect());

pub fn set_language(language: &str) {
  LANGUAGE.store(if language == "ko" { 0 } else { 1 }, Relaxed);
}

pub fn has(key: &str) -> bool {
  TABLE.contains_key(key)
}

/// The words for a key; a key without any stands for itself.
pub fn t(key: &str) -> &str {
  TABLE.get(key).map_or(key, |words| words[LANGUAGE.load(Relaxed)])
}

/// Words with their {holes} filled.
pub fn fill(key: &str, values: &[(&str, &str)]) -> String {
  values.iter().fold(t(key).to_string(), |text, (name, value)| text.replace(&format!("{{{name}}}"), value))
}

/// An error in one line: what went wrong, and with what.
pub fn error_text(error: &FileError) -> String {
  let key = format!("error-{}", error.code);
  let words = t(if has(&key) { &key } else { "error-other" });
  let detail = if error.code == "other" && !error.detail.is_empty() { format!(" ({})", error.detail) } else { String::new() };
  if error.path.is_empty() { format!("{words}{detail}") } else { format!("{words}{detail}: {}", error.path) }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::kit::{body, Pic};

  fn sources(dir: &std::path::Path, all: &mut Vec<String>) {
    for item in std::fs::read_dir(dir).unwrap().flatten() {
      if item.path().is_dir() {
        sources(&item.path(), all);
      } else {
        all.push(std::fs::read_to_string(item.path()).unwrap());
      }
    }
  }

  /// What stands in quotes right after each `start` in the program's own source.
  fn after(start: &str) -> Vec<String> {
    let mut all = Vec::new();
    sources(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut all);
    let name = |rest: &str| rest.split('"').next().unwrap_or_default().to_string();
    all.iter().flat_map(|text| text.split(start).skip(1).map(name).collect::<Vec<_>>()).filter(|word| !word.is_empty() && word.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).collect()
  }

  #[test]
  fn every_word_asked_for_exists_and_none_twice() {
    let used: Vec<String> = [r#" t(""#, r#"(t(""#, r#"fill(""#].iter().flat_map(|start| after(start)).collect();
    assert!(used.len() > 40, "{}", used.len());
    let missing: Vec<_> = used.iter().filter(|word| !has(word)).collect();
    assert!(missing.is_empty(), "{missing:?}");
    let mut keys: Vec<_> = WORDS.iter().map(|(key, _, _)| key).collect();
    keys.sort_unstable();
    keys.dedup();
    assert_eq!(keys.len(), WORDS.len());
  }

  #[test]
  fn both_languages_leave_the_same_holes() {
    let holes = |text: &str| {
      let mut all: Vec<String> = text.split('{').skip(1).filter_map(|rest| rest.split_once('}')).map(|(name, _)| name.to_string()).collect();
      all.sort_unstable();
      all
    };
    let bad: Vec<_> = WORDS.iter().filter(|(_, ko, en)| ko.is_empty() || en.is_empty() || holes(ko) != holes(en)).map(|(key, _, _)| key).collect();
    assert!(bad.is_empty(), "{bad:?}");
  }

  #[test]
  fn every_error_and_kind_of_file_has_words_and_every_kind_an_icon() {
    let codes = after(r#"fail(""#);
    assert!(codes.len() > 8);
    assert!(codes.iter().all(|code| has(&format!("error-{code}"))), "{codes:?}");
    for ext in ["png", "mp4", "mp3", "pdf", "docx", "xlsx", "pptx", "txt", "rs", "zip", "exe", "ttf", "iso", "lnk", "none"] {
      let kind = crate::files::listing::kind_of(ext);
      assert!(has(&format!("kind-{kind}")) && body(Pic::Color(kind)).is_some(), "{ext}: {kind}");
    }
  }
}
