// 셸이 미리보기를 주지 않는 PDF·전자책의 내용 그림.
// 한 장 그리는 데 0.2~1 초가 걸려 박스를 여는 길에서 그리면 박스가 멈춘다.
// 처음에는 종류 그림을 보이고, 뒤에서 하나씩 그려 사용자 폴더의 previews 에 PNG 로 남긴 뒤 박스를 다시 그린다.
// 다음부터는 저장해 둔 그림을 바로 읽는다. 열쇠에 고친 때가 들어 있어 파일이 바뀌면 다시 그린다.

use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::Path;

use super::{lock, Host};
use crate::image::Picture;
use crate::pathx::{extname, join};

const PREVIEW_SIZE: u32 = 64;

impl Host {
    fn wants_preview(path: &str) -> bool {
        matches!(extname(path).to_lowercase().as_str(), ".pdf" | ".epub")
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
                        let picture = if extname(&source).eq_ignore_ascii_case(".epub") {
                            crate::preview::epub_cover(&source, PREVIEW_SIZE)
                        } else {
                            desk.content_preview(&source, PREVIEW_SIZE)
                        };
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
