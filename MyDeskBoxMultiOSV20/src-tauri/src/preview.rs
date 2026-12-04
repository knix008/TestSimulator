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

// ── 박스가 직접 그리는 내용 그림의 종류 ─────────────────────────────────
// 셸에 미리보기 처리기가 있으면 그것을 먼저 쓴다. 없을 때 이 종류는 박스가 그린다.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Pdf,
    Ebook,
    // 묶음 안에 미리보기 그림을 담아 두는 문서 (Office, OpenDocument, 한글 HWPX).
    Package,
    // 글자로 된 파일. 앞부분을 종이에 적어 보인다.
    Text,
    // 그림 파일. 셸이 못 읽으면 직접 읽는다.
    Image,
    Other,
}

const PACKAGE: &[&str] = &[
    "docx", "docm", "dotx", "xlsx", "xlsm", "xltx", "pptx", "pptm", "potx", "ppsx", "vsdx", "odt", "ods", "odp", "odg", "ott", "hwpx",
];
const TEXT: &[&str] = &[
    "txt", "text", "md", "markdown", "log", "csv", "tsv", "json", "jsonc", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "env",
    "properties", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rs", "c", "h", "cpp", "hpp", "cc", "cxx", "cs", "java", "kt", "go",
    "rb", "php", "sh", "bash", "bat", "cmd", "ps1", "psm1", "sql", "html", "htm", "css", "scss", "less", "vue", "svelte", "lua", "r",
    "swift", "m", "dart", "gradle", "cmake", "makefile", "dockerfile", "srt", "vtt", "tex", "rst", "adoc", "diff", "patch",
];
const IMAGE: &[&str] = &["png", "jpg", "jpeg", "gif", "bmp", "webp", "ico"];

pub fn kind_of(path: &str) -> Kind {
    let name = path.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase();
    let ext = match name.rfind('.') {
        Some(i) if i > 0 => name[i + 1..].to_string(),
        // 확장자 없는 Makefile·Dockerfile 같은 것.
        _ => name.clone(),
    };
    let ext = ext.as_str();
    if ext == "pdf" {
        Kind::Pdf
    } else if ext == "epub" {
        Kind::Ebook
    } else if PACKAGE.contains(&ext) {
        Kind::Package
    } else if TEXT.contains(&ext) {
        Kind::Text
    } else if IMAGE.contains(&ext) {
        Kind::Image
    } else {
        Kind::Other
    }
}

// Office·OpenDocument·HWPX 는 저장할 때 첫 장의 그림을 묶음 안에 넣어 둔다 (넣지 않는 설정도 있다).
pub fn package_thumbnail(path: &str, size: u32) -> Option<Picture> {
    let file = File::open(path).ok()?;
    let mut zip = zip::ZipArchive::new(file).ok()?;
    let names = [
        "docProps/thumbnail.jpeg",
        "docProps/thumbnail.jpg",
        "docProps/thumbnail.png",
        "Thumbnails/thumbnail.png",
        "Preview/PrvImage.png",
    ];
    for name in names {
        if let Some(bytes) = read_bytes(&mut zip, name) {
            if let Some(image) = Picture::from_bytes(&bytes) {
                return Some(fit(image, size));
            }
        }
    }
    None
}

pub fn image_file(path: &str, size: u32) -> Option<Picture> {
    let len = std::fs::metadata(path).ok()?.len();
    if len == 0 || len > MAX_COVER * 4 {
        return None;
    }
    Some(fit(Picture::from_file(path)?, size))
}

// 글자 파일의 앞부분. 글자가 아닌 것(NUL 이 섞인 것)은 None.
pub fn text_lines(path: &str, max_lines: usize) -> Option<Vec<String>> {
    let mut file = File::open(path).ok()?;
    let mut buf = vec![0u8; 8192];
    let mut got = 0;
    while got < buf.len() {
        match file.read(&mut buf[got..]) {
            Ok(0) => break,
            Ok(n) => got += n,
            Err(_) => return None,
        }
    }
    buf.truncate(got);
    let text = decode_text(&buf)?;
    let lines: Vec<String> = text
        .lines()
        .take(max_lines)
        .map(|l| l.replace('\t', "    ").chars().filter(|c| !c.is_control()).take(120).collect())
        .collect();
    if lines.iter().all(|l: &String| l.trim().is_empty()) {
        return None;
    }
    Some(lines)
}

fn decode_text(buf: &[u8]) -> Option<String> {
    if buf.len() >= 2 && (buf[0..2] == [0xFF, 0xFE] || buf[0..2] == [0xFE, 0xFF]) {
        let little = buf[0] == 0xFF;
        let units: Vec<u16> = buf[2..]
            .chunks_exact(2)
            .map(|c| if little { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
            .collect();
        return Some(String::from_utf16_lossy(&units));
    }
    let body = buf.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(buf);
    if body.contains(&0) {
        return None;
    }
    // 끝에서 잘린 글자 하나는 버린다.
    Some(match std::str::from_utf8(body) {
        Ok(s) => s.to_string(),
        Err(e) if e.valid_up_to() + 4 >= body.len() => String::from_utf8_lossy(&body[..e.valid_up_to()]).into_owned(),
        Err(_) => String::from_utf8_lossy(body).into_owned(),
    })
}

// 폴더 그림 위에 안에 든 것 몇 개를 얹는다. 하나면 크게, 여럿이면 2×2 로.
// base 가 없으면 단순한 폴더 모양을 그린다.
pub fn folder_cover(base: Option<Picture>, inner: &[Picture], size: u32) -> Picture {
    let mut out = Picture::new(size, size, vec![0; (size * size * 4) as usize]).unwrap();
    match base {
        Some(b) => {
            let b = b.resize(size, size, true);
            over(&mut out, &b, 0, 0);
        }
        None => plain_folder(&mut out),
    }
    let s = size as f64;
    // 폴더 몸통 안쪽.
    let (x0, y0, w, h) = (s * 0.14, s * 0.34, s * 0.72, s * 0.52);
    let shown = &inner[..inner.len().min(4)];
    let cells: Vec<(f64, f64, f64, f64)> = if shown.len() <= 1 {
        vec![(x0, y0, w, h)]
    } else {
        let (cw, ch) = (w / 2.0, h / 2.0);
        (0..shown.len()).map(|i| (x0 + (i % 2) as f64 * cw, y0 + (i / 2) as f64 * ch, cw, ch)).collect()
    };
    for (pic, (cx, cy, cw, ch)) in shown.iter().zip(cells) {
        // 칸 안에 맞추고 흰 테두리 1 칸을 두른다.
        let room_w = (cw - 3.0).max(2.0);
        let room_h = (ch - 3.0).max(2.0);
        let scale = (room_w / pic.width as f64).min(room_h / pic.height as f64);
        let pw = ((pic.width as f64 * scale).round() as u32).max(1);
        let ph = ((pic.height as f64 * scale).round() as u32).max(1);
        let small = pic.resize(pw, ph, true);
        let px = (cx + (cw - pw as f64) / 2.0).round() as i64;
        let py = (cy + (ch - ph as f64) / 2.0).round() as i64;
        let frame = Picture::solid(pw + 2, ph + 2, 255);
        over(&mut out, &frame, px - 1, py - 1);
        over(&mut out, &small, px, py);
    }
    out
}

fn plain_folder(out: &mut Picture) {
    let s = out.width as f64;
    let paint = |out: &mut Picture, x0: f64, y0: f64, x1: f64, y1: f64, rgb: [u8; 3]| {
        for y in (y0 as u32)..(y1 as u32).min(out.height) {
            for x in (x0 as u32)..(x1 as u32).min(out.width) {
                let i = ((y * out.width + x) * 4) as usize;
                out.rgba[i..i + 4].copy_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
            }
        }
    };
    paint(out, s * 0.06, s * 0.16, s * 0.44, s * 0.30, [0xE0, 0xA8, 0x30]);
    paint(out, s * 0.06, s * 0.26, s * 0.94, s * 0.88, [0xF5, 0xC2, 0x4C]);
}

// src 를 dst 의 (x, y) 에 알파로 겹친다. 넘치는 곳은 자른다.
fn over(dst: &mut Picture, src: &Picture, x: i64, y: i64) {
    for sy in 0..src.height as i64 {
        let dy = y + sy;
        if dy < 0 || dy >= dst.height as i64 {
            continue;
        }
        for sx in 0..src.width as i64 {
            let dx = x + sx;
            if dx < 0 || dx >= dst.width as i64 {
                continue;
            }
            let si = ((sy * src.width as i64 + sx) * 4) as usize;
            let di = ((dy * dst.width as i64 + dx) * 4) as usize;
            let sa = src.rgba[si + 3] as f64 / 255.0;
            if sa <= 0.0 {
                continue;
            }
            let da = dst.rgba[di + 3] as f64 / 255.0;
            let oa = sa + da * (1.0 - sa);
            for c in 0..3 {
                let v = (src.rgba[si + c] as f64 * sa + dst.rgba[di + c] as f64 * da * (1.0 - sa)) / oa;
                dst.rgba[di + c] = v.round().clamp(0.0, 255.0) as u8;
            }
            dst.rgba[di + 3] = (oa * 255.0).round() as u8;
        }
    }
}

// 긴 쪽을 size 로 맞춘다. 작은 그림은 그대로 둔다.
pub fn fit(image: Picture, size: u32) -> Picture {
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

    fn make_zip(path: &std::path::Path, files: &[(&str, Vec<u8>)]) -> String {
        let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, data) in files {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn kinds_follow_the_extension() {
        assert_eq!(kind_of("C:\\a\\보고서.PDF"), Kind::Pdf);
        assert_eq!(kind_of("/x/책.epub"), Kind::Ebook);
        assert_eq!(kind_of("a.docx"), Kind::Package);
        assert_eq!(kind_of("a.hwpx"), Kind::Package);
        assert_eq!(kind_of("main.rs"), Kind::Text);
        assert_eq!(kind_of("/src/Makefile"), Kind::Text);
        assert_eq!(kind_of("a.webp"), Kind::Image);
        assert_eq!(kind_of("a.exe"), Kind::Other);
        assert_eq!(kind_of(".gitignore"), Kind::Other);
    }

    #[test]
    fn office_and_opendocument_files_show_their_saved_thumbnail() {
        let dir = std::env::temp_dir().join(format!("mdb-pkg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let docx = make_zip(&dir.join("a.docx"), &[("docProps/thumbnail.png", png_bytes(120, 160))]);
        let odt = make_zip(&dir.join("a.odt"), &[("Thumbnails/thumbnail.png", png_bytes(160, 120))]);
        let hwpx = make_zip(&dir.join("a.hwpx"), &[("Preview/PrvImage.png", png_bytes(100, 140))]);
        let bare = make_zip(&dir.join("b.docx"), &[("word/document.xml", b"<w/>".to_vec())]);
        let p = package_thumbnail(&docx, 64).unwrap();
        assert_eq!((p.width, p.height), (48, 64));
        assert_eq!(package_thumbnail(&odt, 64).map(|p| (p.width, p.height)), Some((64, 48)));
        assert!(package_thumbnail(&hwpx, 64).is_some());
        assert!(package_thumbnail(&bare, 64).is_none(), "saved without a thumbnail");
    }

    #[test]
    fn text_files_give_their_first_lines_and_binary_gives_none() {
        let dir = std::env::temp_dir().join(format!("mdb-text-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let utf8 = dir.join("a.txt");
        std::fs::write(&utf8, "\u{feff}첫 줄\n\t둘째\n셋째\n").unwrap();
        assert_eq!(text_lines(&utf8.to_string_lossy(), 2).unwrap(), vec!["첫 줄", "    둘째"]);
        let utf16 = dir.join("b.txt");
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend("hello".encode_utf16().flat_map(|u| u.to_le_bytes()));
        std::fs::write(&utf16, bytes).unwrap();
        assert_eq!(text_lines(&utf16.to_string_lossy(), 5).unwrap(), vec!["hello"]);
        let binary = dir.join("c.txt");
        std::fs::write(&binary, [0x50u8, 0x4B, 0, 0, 1, 2]).unwrap();
        assert!(text_lines(&binary.to_string_lossy(), 5).is_none());
        let blank = dir.join("d.txt");
        std::fs::write(&blank, "\n\n  \n").unwrap();
        assert!(text_lines(&blank.to_string_lossy(), 5).is_none());
    }

    #[test]
    fn a_folder_cover_lays_its_contents_over_the_folder() {
        let red = Picture::new(10, 10, [255u8, 0, 0, 255].repeat(100)).unwrap();
        let one = folder_cover(None, &[red.clone()], 64);
        assert_eq!((one.width, one.height), (64, 64));
        let at = |p: &Picture, x: u32, y: u32| p.rgba[((y * p.width + x) * 4) as usize..((y * p.width + x) * 4 + 4) as usize].to_vec();
        // 하나면 폴더 몸통 가운데에 크게.
        assert_eq!(at(&one, 32, 39), vec![255, 0, 0, 255]);
        // 넷이면 2×2: 왼쪽 위 칸과 오른쪽 아래 칸.
        let four = folder_cover(None, &[red.clone(), red.clone(), red.clone(), red], 64);
        assert_eq!(at(&four, 22, 29), vec![255, 0, 0, 255]);
        assert_eq!(at(&four, 41, 47), vec![255, 0, 0, 255]);
        // 몸통 밖(위쪽 가장자리)은 비어 있다.
        assert_eq!(at(&four, 32, 2)[3], 0);
    }
}
