// A file on a web server read in pieces (HTTP range requests), so that a few files can be taken
// out of a big zip archive without downloading all of it.
use std::collections::VecDeque;
use std::io::{self, Read, Seek, SeekFrom};
use std::rc::Rc;

const BLOCK: u64 = 512 * 1024;
/// Blocks kept: reading a zip jumps between its directory and its entries.
const KEPT: usize = 4;
const ATTEMPTS: u32 = 3;

/// Gets bytes `from..=to` of the file.
pub type Fetch<'a> = Box<dyn FnMut(u64, u64) -> Result<Vec<u8>, String> + 'a>;

pub struct RangedFile<'a> {
    fetch: Fetch<'a>,
    length: u64,
    position: u64,
    blocks: VecDeque<(u64, Rc<Vec<u8>>)>,
}

impl<'a> RangedFile<'a> {
    pub fn new(length: u64, fetch: Fetch<'a>) -> Self {
        RangedFile { fetch, length, position: 0, blocks: VecDeque::new() }
    }

    /// The file at `url`. `stopped` ends it between two requests.
    pub fn open(url: &str, user_agent: &'static str, quiet: std::time::Duration, stopped: &'a dyn Fn() -> bool) -> Result<Self, String> {
        let agent = ureq::AgentBuilder::new().timeout_connect(quiet).timeout_read(quiet).build();
        let head = agent.head(url).set("User-Agent", user_agent).call().map_err(|e| e.to_string())?;
        let length = head.header("Content-Length").and_then(|value| value.parse().ok()).ok_or("the server does not say the size")?;
        // Where the release really is: asking there saves a redirect for every piece.
        let place = head.get_url().to_string();
        let get = move |from: u64, to: u64| -> Result<Vec<u8>, String> {
            let mut problem = String::new();
            for _ in 0..ATTEMPTS {
                if stopped() {
                    return Err("stopped".into());
                }
                let outcome = agent.get(&place).set("User-Agent", user_agent).set("Range", &format!("bytes={from}-{to}")).call().map_err(|e| e.to_string()).and_then(|response| {
                    if response.status() != 206 {
                        return Err("the server does not send parts of a file".to_string());
                    }
                    let mut bytes = Vec::new();
                    response.into_reader().take(to - from + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
                    Ok(bytes)
                });
                match outcome {
                    Ok(bytes) if bytes.len() as u64 == to - from + 1 => return Ok(bytes),
                    Ok(_) => problem = "the connection ended early".into(),
                    Err(message) => problem = message,
                }
            }
            Err(problem)
        };
        Ok(Self::new(length, Box::new(get)))
    }

    fn block(&mut self, index: u64) -> io::Result<Rc<Vec<u8>>> {
        if let Some((_, bytes)) = self.blocks.iter().find(|(at, _)| *at == index) {
            return Ok(bytes.clone());
        }
        let from = index * BLOCK;
        let to = (from + BLOCK).min(self.length) - 1;
        let bytes = Rc::new((self.fetch)(from, to).map_err(io::Error::other)?);
        if self.blocks.len() == KEPT {
            self.blocks.pop_front();
        }
        self.blocks.push_back((index, bytes.clone()));
        Ok(bytes)
    }
}

impl Read for RangedFile<'_> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.position >= self.length || out.is_empty() {
            return Ok(0);
        }
        let bytes = self.block(self.position / BLOCK)?;
        let rest = bytes.get((self.position % BLOCK) as usize..).unwrap_or_default();
        let count = rest.len().min(out.len());
        out[..count].copy_from_slice(&rest[..count]);
        self.position += count as u64;
        Ok(count)
    }
}

impl Seek for RangedFile<'_> {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let place = match to {
            SeekFrom::Start(at) => Some(at),
            SeekFrom::End(by) => self.length.checked_add_signed(by),
            SeekFrom::Current(by) => self.position.checked_add_signed(by),
        };
        self.position = place.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "before the start of the file"))?;
        Ok(self.position)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::io::Write;

    #[test]
    fn a_file_is_taken_out_of_a_zip_without_reading_all_of_it() {
        let mut zip = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for name in ["big1.bin", "wanted.txt", "big2.bin"] {
            zip.start_file(name, stored).unwrap();
            if name == "wanted.txt" {
                zip.write_all(b"hello").unwrap();
            } else {
                zip.write_all(&vec![7u8; 6 * BLOCK as usize]).unwrap();
            }
        }
        let bytes = zip.finish().unwrap().into_inner();
        let got = Cell::new(0);
        let file = RangedFile::new(bytes.len() as u64, Box::new(|from, to| {
            got.set(got.get() + to - from + 1);
            Ok(bytes[from as usize..=to as usize].to_vec())
        }));
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let mut text = String::new();
        archive.by_name("wanted.txt").unwrap().read_to_string(&mut text).unwrap();
        assert_eq!(text, "hello");
        assert!(got.get() <= 3 * BLOCK, "{} of {} bytes were read", got.get(), bytes.len());
    }

    #[test]
    fn a_failed_piece_is_an_error() {
        let mut file = RangedFile::new(10, Box::new(|_, _| Err("stopped".into())));
        assert_eq!(file.read(&mut [0; 4]).unwrap_err().to_string(), "stopped");
    }
}
