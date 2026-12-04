// 박스 안의 내용 그림: PDF·전자책·Office 문서·글 파일·폴더.
// 셸이 미리보기를 주면 그것을 쓰고, 주지 않으면 박스가 그린다. 그림 파일은 셸이 곧바로 주므로 여기 넣지 않는다.
// 한 장 그리는 데 0.2~1 초가 걸려 박스를 여는 길에서 그리면 박스가 멈춘다.
// 처음에는 종류 그림을 보이고, 뒤에서 하나씩 그려 사용자 폴더의 previews 에 PNG 로 남긴 뒤 박스를 다시 그린다.
// 다음부터는 저장해 둔 그림을 바로 읽는다. 열쇠에 고친 때가 들어 있어 파일이 바뀌면 다시 그린다.

use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::Path;

use super::{lock, Host};
use crate::desktop::{is_shell_item, Desktop};
use crate::image::Picture;
use crate::preview::Kind;
use crate::pathx::{extname, join};

const PREVIEW_SIZE: u32 = 64;

impl Host {
    // 박스가 내용 그림을 그려 볼 것: 셸이 미리보기를 주지 않는 문서·글·그림, 그리고 폴더.
    // 셸이 주면 그것을 쓴다 (draw_preview). 그릴 것이 없으면 빈 파일을 남겨 종류 그림을 쓴다.
    fn wants_preview(path: &str) -> bool {
        if path.is_empty() || is_shell_item(path) || extname(path).eq_ignore_ascii_case(".lnk") {
            return false;
        }
        match crate::preview::kind_of(path) {
            Kind::Other | Kind::Image => Path::new(path).is_dir(),
            _ => true,
        }
    }

    fn preview_file(&self, key: &str) -> Option<String> {
        let dir = self.ui.user_dir();
        if dir.is_empty() {
            return None;
        }
        let mut h = DefaultHasher::new();
        key.hash(&mut h);
        Some(join(&join(&dir, "previews"), &format!("{:016x}.png", h.finish())))
    }

    // 저장해 둔 미리보기. 아직 없으면 그릴 차례에 넣고 None 이라 종류 그림을 쓴다.
    // 그려 보았지만 그림이 없던 파일(암호 걸린 PDF, 표지 없는 책)은 빈 파일로 남겨 다시 그리지 않는다.
    pub(crate) fn cached_preview(&mut self, key: &str, path: &str) -> Option<Picture> {
        if !Self::wants_preview(path) {
            return None;
        }
        let file = self.preview_file(key)?;
        if let Ok(meta) = fs::metadata(&file) {
            if meta.len() == 0 {
                return None;
            }
            if let Some(found) = Picture::from_file(&file) {
                return Some(found);
            }
        }
        if !self.preview_queue.iter().any(|(k, _)| k == key) {
            self.preview_queue.push_back((key.to_string(), path.to_string()));
        }
        self.run_previews();
        None
    }

    fn run_previews(&mut self) {
        if self.preview_busy || self.preview_queue.is_empty() {
            return;
        }
        let Some(shared) = self.shared() else { return };
        self.preview_busy = true;
        let ui = self.ui.clone();
        ui.spawn(Box::pin(async move {
            loop {
                let (job, desk, ui) = {
                    let mut h = lock(&shared);
                    let next = loop {
                        let Some((key, path)) = h.preview_queue.pop_front() else { break None };
                        if h.closing {
                            h.preview_queue.clear();
                            break None;
                        }
                        if let Some(file) = h.preview_file(&key) {
                            break Some((key, path, file));
                        }
                    };
                    if next.is_none() {
                        h.preview_busy = false;
                    }
                    (next, h.desk.clone(), h.ui.clone())
                };
                let Some((key, path, file)) = job else { break };
                let target = file.clone();
                let source = path.clone();
                let drawn = ui
                    .blocking(Box::new(move || {
                        let picture = draw_preview(desk.as_ref(), &source);
                        if let Some(dir) = Path::new(&target).parent() {
                            let _ = fs::create_dir_all(dir);
                        }
                        let bytes = picture.map(|p| p.png()).unwrap_or_default();
                        let found = !bytes.is_empty();
                        let _ = fs::write(&target, bytes);
                        found
                    }))
                    .await;
                if !drawn {
                    continue;
                }
                let mut h = lock(&shared);
                if h.closing {
                    continue;
                }
                // 종류 그림으로 담아 둔 것을 지우고, 그 파일이 든 박스만 다시 그린다.
                h.thumbs.remove(&key);
                h.drag_icons.remove(&path);
                let ids: Vec<String> =
                    h.state.fences.iter().filter(|f| f.items.iter().any(|i| i.path == path)).map(|f| f.id.clone()).collect();
                for id in ids {
                    h.push(&id);
                }
            }
        }));
    }
}

// 폴더에서 들여다볼 파일 수와 얹을 그림 수. 그리기가 느린 PDF 가 많아도 오래 걸리지 않게 줄인다.
const FOLDER_TRIES: usize = 12;
const FOLDER_SHOWS: usize = 4;

fn draw_preview(desk: &dyn Desktop, path: &str) -> Option<Picture> {
    if Path::new(path).is_dir() {
        return folder_preview(desk, path);
    }
    file_preview(desk, path)
}

// 셸의 미리보기가 먼저다. 바탕화면에서 탐색기가 보이는 그림과 같다. 없으면 박스가 그린다.
fn file_preview(desk: &dyn Desktop, path: &str) -> Option<Picture> {
    if let Some(shot) = desk.thumbnail(path) {
        return Some(shot);
    }
    match crate::preview::kind_of(path) {
        Kind::Ebook => crate::preview::epub_cover(path, PREVIEW_SIZE),
        Kind::Package => crate::preview::package_thumbnail(path, PREVIEW_SIZE),
        Kind::Image => crate::preview::image_file(path, PREVIEW_SIZE),
        Kind::Pdf | Kind::Text => desk.content_preview(path, PREVIEW_SIZE),
        Kind::Other => None,
    }
}

// 폴더 그림 위에 안에 든 것 몇 개를 얹는다. 그림 파일을 먼저 고른다.
// 내용을 보일 것이 하나도 없으면 None 이라 셸의 폴더 그림을 그대로 쓴다.
fn folder_preview(desk: &dyn Desktop, dir: &str) -> Option<Picture> {
    let list = fs::read_dir(dir).ok()?;
    let mut files: Vec<(u8, String, String)> = list
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let low = name.to_lowercase();
            if name.starts_with('.') || low == "desktop.ini" || low == "thumbs.db" || hidden(&e) {
                return None;
            }
            let rank = match crate::preview::kind_of(&name) {
                Kind::Image => 0,
                Kind::Pdf | Kind::Package | Kind::Ebook => 1,
                Kind::Text => 2,
                Kind::Other => 3,
            };
            Some((rank, low, join(dir, &name)))
        })
        .collect();
    files.sort();
    let mut shown = Vec::new();
    for (_, _, file) in files.into_iter().take(FOLDER_TRIES) {
        if let Some(pic) = file_preview(desk, &file) {
            shown.push(pic);
            if shown.len() == FOLDER_SHOWS {
                break;
            }
        }
    }
    if shown.is_empty() {
        return None;
    }
    Some(crate::preview::folder_cover(desk.file_icon(dir), &shown, PREVIEW_SIZE))
}

#[cfg(windows)]
fn hidden(entry: &fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    // FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM
    entry.metadata().map(|m| m.file_attributes() & 0x6 != 0).unwrap_or(false)
}

#[cfg(not(windows))]
fn hidden(_entry: &fs::DirEntry) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use serde_json::json;
    use std::fs;

    fn held(k: &Kit) -> String {
        k.fence(0).items[0].path.clone()
    }

    fn previews(k: &Kit) -> Vec<(String, u64)> {
        let dir = crate::pathx::join(&k.user, "previews");
        let Ok(list) = fs::read_dir(&dir) else { return vec![] };
        list.filter_map(|e| e.ok()).map(|e| (e.file_name().to_string_lossy().into_owned(), e.metadata().unwrap().len())).collect()
    }

    #[test]
    fn an_ebook_shows_its_cover_once_drawn_in_the_background_and_reuses_it() {
        let dir = room();
        let book = crate::preview::sample_epub(&dir, "책.epub");
        let k = kit(base_state(json!({ "fences": [{ "id": "a", "items": [{ "name": "책.epub", "path": book }] }] })));
        // 열 때는 종류 그림을 보이고 뒤로 미룬다. 미뤄 둔 일을 풀기 전에 표지를 들고 오면 안 된다.
        k.h().open_all();
        let path = held(&k);
        let cover = crate::preview::epub_cover(&path, 64).unwrap().data_url();
        assert_ne!(k.h().thumb(&path), cover, "drew the cover on the opening path");
        k.settle();
        assert_eq!(k.h().thumb(&path), cover);
        let saved = previews(&k);
        assert_eq!(saved.len(), 1);
        assert!(saved[0].1 > 0);
        // 다음에는 저장해 둔 것을 곧바로 쓴다. 다시 그리지 않는다.
        k.h().thumbs.clear();
        assert_eq!(k.h().thumb(&path), cover);
        assert!(k.h().preview_queue.is_empty());
        assert!(!k.h().preview_busy);
    }

    #[test]
    fn a_folder_shows_what_it_holds_and_a_docx_its_saved_thumbnail() {
        let dir = room();
        let folder = crate::pathx::join(&dir, "모음");
        fs::create_dir_all(&folder).unwrap();
        crate::preview::sample_epub(&folder, "책.epub");
        fs::write(crate::pathx::join(&folder, "desktop.ini"), "[.ShellClassInfo]").unwrap();
        let empty = crate::pathx::join(&dir, "빈 폴더");
        fs::create_dir_all(&empty).unwrap();
        let k = kit(base_state(json!({ "fences": [{ "id": "a", "items": [
            { "name": "모음", "path": folder }, { "name": "빈 폴더", "path": empty }
        ] }] })));
        // 열 때는 폴더 그림을 보이고 뒤로 미룬다.
        k.h().open_all();
        let items = k.fence(0).items.clone();
        let (full, bare) = (items[0].path.clone(), items[1].path.clone());
        let before = k.h().thumb(&full);
        k.settle();
        let after = k.h().thumb(&full);
        assert_ne!(after, before, "the folder did not get a cover");
        let cover = crate::preview::folder_cover(None, &[crate::preview::epub_cover(&crate::pathx::join(&full, "책.epub"), 64).unwrap()], 64);
        assert_eq!(after, cover.data_url());
        // 보일 것이 없는 폴더는 종류 그림 그대로다.
        let plain = k.h().thumb(&bare);
        k.settle();
        k.h().thumbs.clear();
        assert_eq!(k.h().thumb(&bare), plain);
    }

    #[test]
    fn a_file_without_a_preview_is_tried_once() {
        let dir = room();
        let pdf = crate::pathx::join(&dir, "암호.pdf");
        fs::write(&pdf, b"not really a pdf").unwrap();
        let k = kit(base_state(json!({ "fences": [{ "id": "a", "items": [{ "name": "암호.pdf", "path": pdf }] }] })));
        k.open_all();
        let path = held(&k);
        let first = k.h().thumb(&path);
        let saved = previews(&k);
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].1, 0, "a failed try is remembered as an empty file");
        k.h().thumbs.clear();
        assert_eq!(k.h().thumb(&path), first);
        assert!(k.h().preview_queue.is_empty());
        assert!(!k.h().preview_busy);
    }
}
