// 미리보기 처리기가 없는 파일의 내용 그림.
// 전자책(EPUB)은 ZIP 묶음이고, 안의 OPF 목록이 표지 그림을 가리킨다. 그 그림을 꺼낸다.

use std::fs::File;
use std::io::Read;

use crate::image::Picture;

// 표지로 쓸 그림 한 장의 최대 크기. 이보다 크면 묶음이 이상한 것으로 본다.
const MAX_COVER: u64 = 24 * 1024 * 1024;

pub fn epub_cover(path: &str, size: u32) -> Option<Picture> {
    let file = File::open(path).ok()?;
    let mut zip = zip::ZipArchive::new(file).ok()?;
    let container = read_text(&mut zip, "META-INF/container.xml")?;
    let opf_path = tags(&container).into_iter().find(|t| t.name == "rootfile").and_then(|t| t.attr("full-path"))?;
    let opf = read_text(&mut zip, &opf_path)?;
    let href = cover_href(&opf)?;
    let base = match opf_path.rfind('/') {
        Some(i) => &opf_path[..=i],
        None => "",
    };
    let inner = resolve(base, &percent_decode(&href));
    let bytes = read_bytes(&mut zip, &inner)?;
    let image = Picture::from_bytes(&bytes)?;
    Some(fit(image, size))
}

// 긴 쪽을 size 로 맞춘다. 작은 그림은 그대로 둔다.
fn fit(image: Picture, size: u32) -> Picture {
    let long = image.width.max(image.height);
    if long <= size || long == 0 {
        return image;
    }
    let scale = size as f64 / long as f64;
    let w = ((image.width as f64 * scale).round() as u32).max(1);
    let h = ((image.height as f64 * scale).round() as u32).max(1);
    image.resize(w, h, true)
}

// OPF 목록에서 표지 그림의 위치. EPUB 3 의 cover-image, EPUB 2 의 <meta name="cover">,
// 이름에 cover 가 든 그림, 그래도 없으면 첫 그림 순으로 찾는다.
fn cover_href(opf: &str) -> Option<String> {
    let all = tags(opf);
    let items: Vec<&Tag> = all.iter().filter(|t| t.name == "item").collect();
    let is_image = |t: &Tag| t.attr("media-type").map(|m| m.to_ascii_lowercase().starts_with("image/")).unwrap_or(false);
    if let Some(found) = items.iter().find(|t| t.attr("properties").map(|p| p.split_whitespace().any(|w| w == "cover-image")).unwrap_or(false)) {
        return found.attr("href");
    }
    let meta_id = all
        .iter()
        .find(|t| t.name == "meta" && t.attr("name").map(|n| n.eq_ignore_ascii_case("cover")).unwrap_or(false))
        .and_then(|t| t.attr("content"));
    if let Some(id) = meta_id {
        if let Some(found) = items.iter().find(|t| t.attr("id").as_deref() == Some(id.as_str()) && is_image(t)) {
            return found.attr("href");
        }
    }
    let named = |t: &&&Tag| {
        let id = t.attr("id").unwrap_or_default().to_ascii_lowercase();
        let href = t.attr("href").unwrap_or_default().to_ascii_lowercase();
        id.contains("cover") || href.contains("cover")
    };
    if let Some(found) = items.iter().filter(|t| is_image(t)).find(named) {
        return found.attr("href");
    }
    items.iter().find(|t| is_image(t)).and_then(|t| t.attr("href"))
}

fn read_bytes(zip: &mut zip::ZipArchive<File>, name: &str) -> Option<Vec<u8>> {
    // 묶음에 따라 대소문자가 다르게 적혀 있다.
    let real = if zip.index_for_name(name).is_some() {
        name.to_string()
    } else {
        let low = name.to_ascii_lowercase();
        zip.file_names().find(|n| n.to_ascii_lowercase() == low)?.to_string()
    };
    let mut entry = zip.by_name(&real).ok()?;
    if entry.size() > MAX_COVER {
        return None;
    }
    let mut out = Vec::with_capacity(entry.size() as usize);
    entry.read_to_end(&mut out).ok()?;
    Some(out)
}

fn read_text(zip: &mut zip::ZipArchive<File>, name: &str) -> Option<String> {
    let bytes = read_bytes(zip, name)?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

// "../images/a.jpg" 같은 상대 위치를 묶음 안의 위치로 바꾼다.
fn resolve(base: &str, href: &str) -> String {
    let href = href.split('#').next().unwrap_or("");
    let mut parts: Vec<&str> = base.split('/').filter(|p| !p.is_empty()).collect();
    for part in href.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p),
        }
    }
    parts.join("/")
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |b: u8| (b as char).to_digit(16);
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((hi * 16 + lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ── 아주 작은 태그 읽개 ─────────────────────────────────────────────────
// OPF 와 container.xml 에서 태그 이름과 속성만 있으면 된다. 이름공간 접두어(opf:item)는 뗀다.

struct Tag {
    name: String,
    attrs: Vec<(String, String)>,
}

impl Tag {
    fn attr(&self, key: &str) -> Option<String> {
        self.attrs.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| unescape(v))
    }
}

fn local(name: &str) -> String {
    name.rsplit(':').next().unwrap_or(name).to_ascii_lowercase()
}

fn tags(text: &str) -> Vec<Tag> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find('<') {
        rest = &rest[start + 1..];
        if rest.starts_with('/') || rest.starts_with('!') || rest.starts_with('?') {
            continue;
        }
        let Some(end) = tag_end(rest) else { break };
        let body = &rest[..end];
        rest = &rest[end + 1..];
        let body = body.trim_end_matches('/');
        let name_end = body.find(|c: char| c.is_whitespace()).unwrap_or(body.len());
        let name = local(&body[..name_end]);
        out.push(Tag { name, attrs: attributes(&body[name_end..]) });
    }
    out
}

// 따옴표 안의 '>' 는 태그 끝이 아니다.
fn tag_end(s: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    for (i, c) in s.char_indices() {
        match (quote, c) {
            (None, '"') | (None, '\'') => quote = Some(c),
            (Some(q), c) if c == q => quote = None,
            (None, '>') => return Some(i),
            _ => {}
        }
    }
    None
}

fn attributes(s: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut rest = s;
    while let Some(eq) = rest.find('=') {
        let key = rest[..eq].trim().rsplit(char::is_whitespace).next().unwrap_or("").to_string();
        let after = rest[eq + 1..].trim_start();
        let Some(q) = after.chars().next().filter(|c| *c == '"' || *c == '\'') else { break };
        let Some(close) = after[1..].find(q) else { break };
        out.push((local(&key), after[1..1 + close].to_string()));
        rest = &after[close + 2..];
    }
    out
}

fn unescape(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">")
}

// 검사용 전자책: 200x300 표지가 든 묶음.
#[cfg(test)]
pub(crate) fn sample_epub(dir: &str, name: &str) -> String {
    use std::io::Write;
    let path = crate::pathx::join(dir, name);
    let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let files: [(&str, Vec<u8>); 3] = [
        ("META-INF/container.xml", br#"<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>"#.to_vec()),
        ("content.opf", br#"<package><manifest><item id="c" href="cover.png" media-type="image/png" properties="cover-image"/></manifest></package>"#.to_vec()),
        ("cover.png", Picture::solid(200, 300, 90).png()),
    ];
    for (n, data) in files {
        zip.start_file(n, opts).unwrap();
        zip.write_all(&data).unwrap();
    }
    zip.finish().unwrap();
    path
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn png_bytes(w: u32, h: u32) -> Vec<u8> {
        Picture::solid(w, h, 200).png()
    }

    fn make_epub(dir: &std::path::Path, files: &[(&str, Vec<u8>)]) -> String {
        let path = dir.join("book.epub");
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, data) in files {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
        path.to_string_lossy().into_owned()
    }

    const CONTAINER: &str = r#"<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#;

    #[test]
    fn reads_the_epub3_cover_image_and_shrinks_it() {
        let dir = tempfile::tempdir().unwrap();
        let opf = r#"<package><manifest>
            <item id="a" href="images/inside.png" media-type="image/png"/>
            <item id="c" href="images/My%20Cover.png" media-type="image/png" properties="cover-image"/>
        </manifest></package>"#;
        let path = make_epub(
            dir.path(),
            &[
                ("META-INF/container.xml", CONTAINER.as_bytes().to_vec()),
                ("OEBPS/content.opf", opf.as_bytes().to_vec()),
                ("OEBPS/images/inside.png", png_bytes(10, 10)),
                ("OEBPS/images/My Cover.png", png_bytes(200, 300)),
            ],
        );
        let cover = epub_cover(&path, 64).expect("no cover");
        assert_eq!((cover.width, cover.height), (43, 64));
    }

    #[test]
    fn follows_the_epub2_cover_meta_with_relative_paths() {
        let dir = tempfile::tempdir().unwrap();
        let opf = r#"<opf:package><opf:metadata><meta content="cov" name="cover"/></opf:metadata><opf:manifest>
            <opf:item id="first" href="../art/first.png" media-type="image/png"/>
            <opf:item id="cov" href="../art/front.png" media-type="image/png"/>
        </opf:manifest></opf:package>"#;
        let path = make_epub(
            dir.path(),
            &[
                ("META-INF/container.xml", CONTAINER.as_bytes().to_vec()),
                ("OEBPS/content.opf", opf.as_bytes().to_vec()),
                ("art/first.png", png_bytes(5, 5)),
                ("art/front.png", png_bytes(30, 40)),
            ],
        );
        let cover = epub_cover(&path, 64).expect("no cover");
        assert_eq!((cover.width, cover.height), (30, 40));
    }

    #[test]
    fn a_broken_or_imageless_book_has_no_cover() {
        let dir = tempfile::tempdir().unwrap();
        let path = make_epub(
            dir.path(),
            &[("META-INF/container.xml", CONTAINER.as_bytes().to_vec()), ("OEBPS/content.opf", b"<package><manifest/></package>".to_vec())],
        );
        assert!(epub_cover(&path, 64).is_none());
        let junk = dir.path().join("junk.epub");
        std::fs::write(&junk, b"not a zip").unwrap();
        assert!(epub_cover(&junk.to_string_lossy(), 64).is_none());
    }

    #[test]
    fn resolves_relative_paths() {
        assert_eq!(resolve("OEBPS/", "images/a.jpg"), "OEBPS/images/a.jpg");
        assert_eq!(resolve("OEBPS/text/", "../images/a.jpg#x"), "OEBPS/images/a.jpg");
        assert_eq!(resolve("", "./a.jpg"), "a.jpg");
        assert_eq!(percent_decode("My%20Cover%2Fx.png"), "My Cover/x.png");
        assert_eq!(percent_decode("100%"), "100%");
    }
}
