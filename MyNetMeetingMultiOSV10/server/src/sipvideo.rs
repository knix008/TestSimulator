//! Video from and to SIP room systems: H.264 over RTP (RFC 6184, packetization mode 1).
//!
//! A room system that offers H.264 beside its sound gets a video line too (sip.rs). What its camera
//! sends is put back together into whole frames (Annex B: each NAL unit after 00 00 00 01) and goes
//! to everyone in the meeting, whose windows decode it (hub.rs `phoneVideo`). What the room sees is
//! made by the meeting's phone bridge window (the active speaker, encoded as H.264) and goes out as
//! RTP from here. A window that has to start decoding asks for a key frame: an RTCP picture loss
//! indication (PLI, RFC 4585) to the room system.

/// One payload type in an SDP media section: its number and what the rtpmap and fmtp lines say.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct VideoOffer {
    pub port: u16,
    /// The section's own address (c= inside the section), if any.
    pub ip: Option<std::net::IpAddr>,
    /// The H.264 payload type chosen (packetization mode 1 preferred), or None: no H.264.
    pub pt: Option<u8>,
    /// The first payload type listed (to refuse the section with).
    pub first: u8,
    pub rtcp_mux: bool,
}

/// The video section of an SDP body (m=video), if there is one.
pub fn parse_video(body: &str) -> Option<VideoOffer> {
    let mut in_video = false;
    let mut offer: Option<VideoOffer> = None;
    let mut h264: Vec<u8> = Vec::new();
    let mut mode1: Vec<u8> = Vec::new();
    for line in body.lines().map(str::trim) {
        if let Some(m) = line.strip_prefix("m=") {
            in_video = m.starts_with("video ");
            if in_video && offer.is_none() {
                let mut it = m.split_whitespace().skip(1);
                let port = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
                let first = it.nth(1).and_then(|x| x.parse().ok()).unwrap_or(96);
                offer = Some(VideoOffer { port, first, ..Default::default() });
            }
            continue;
        }
        if !in_video {
            continue;
        }
        let Some(o) = offer.as_mut() else { continue };
        if let Some(c) = line.strip_prefix("c=IN IP4 ").or_else(|| line.strip_prefix("c=IN IP6 ")) {
            o.ip = c.split('/').next().and_then(|x| x.trim().parse().ok());
        } else if let Some(a) = line.strip_prefix("a=rtpmap:") {
            if let Some((pt, name)) = a.split_once(' ') {
                if name.to_ascii_uppercase().starts_with("H264/") {
                    h264.extend(pt.trim().parse::<u8>().ok());
                }
            }
        } else if let Some(a) = line.strip_prefix("a=fmtp:") {
            if let Some((pt, params)) = a.split_once(' ') {
                if params.replace(' ', "").contains("packetization-mode=1") {
                    mode1.extend(pt.trim().parse::<u8>().ok());
                }
            }
        } else if line == "a=rtcp-mux" {
            o.rtcp_mux = true;
        }
    }
    let mut o = offer?;
    o.pt = h264.iter().copied().find(|p| mode1.contains(p)).or_else(|| h264.first().copied());
    Some(o)
}

/// The SDP media section this side sends for video (an answer to `offer`, or an offer when None).
pub fn video_section(port: u16, pt: u8) -> String {
    format!("m=video {port} RTP/AVP {pt}\r\na=rtpmap:{pt} H264/90000\r\na=fmtp:{pt} profile-level-id=42e01f;packetization-mode=1\r\na=rtcp-fb:{pt} nack pli\r\na=sendrecv\r\n")
}

/// The NAL units of an Annex B stream (start codes 00 00 01 or 00 00 00 01).
pub fn split_annexb(data: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    let mut i = 0;
    while i + 3 <= data.len() {
        if data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1 {
            starts.push(i + 3);
            i += 3;
        } else {
            i += 1;
        }
    }
    let mut out = Vec::new();
    for (k, &s) in starts.iter().enumerate() {
        let mut end = starts.get(k + 1).map(|n| n - 3).unwrap_or(data.len());
        // A four-byte start code leaves a zero at the end of the unit before it.
        while end > s && data[end - 1] == 0 && k + 1 < starts.len() {
            end -= 1;
        }
        if end > s {
            out.push(&data[s..end]);
        }
    }
    out
}

/// RTP payloads for one frame (Annex B): small units whole, large ones in FU-A pieces.
pub fn packetize(annexb: &[u8], mtu: usize) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    for nal in split_annexb(annexb) {
        if nal.len() <= mtu {
            out.push(nal.to_vec());
            continue;
        }
        let header = nal[0];
        let indicator = (header & 0xE0) | 28;
        let body = &nal[1..];
        let chunks: Vec<&[u8]> = body.chunks(mtu - 2).collect();
        for (i, c) in chunks.iter().enumerate() {
            let mut fu = (header & 0x1F) | if i == 0 { 0x80 } else { 0 };
            if i + 1 == chunks.len() {
                fu |= 0x40;
            }
            let mut p = Vec::with_capacity(c.len() + 2);
            p.push(indicator);
            p.push(fu);
            p.extend_from_slice(c);
            out.push(p);
        }
    }
    out
}

/// Puts frames back together from RTP payloads (single units, STAP-A, FU-A).
#[derive(Default)]
pub struct Depacketizer {
    frame: Vec<u8>,
    fu: Vec<u8>,
    in_fu: bool,
    broken: bool,
    last_seq: Option<u16>,
    key: bool,
}

impl Depacketizer {
    fn unit(&mut self, nal: &[u8]) {
        if nal.is_empty() {
            return;
        }
        if matches!(nal[0] & 0x1F, 5 | 7 | 8) {
            self.key = true;
        }
        self.frame.extend_from_slice(&[0, 0, 0, 1]);
        self.frame.extend_from_slice(nal);
    }

    /// One packet (`seq`, `marker`, payload): a whole frame (Annex B, whether it can start a decoder)
    /// when the marker ends it. A frame with a packet lost is dropped.
    pub fn push(&mut self, seq: u16, marker: bool, payload: &[u8]) -> Option<(Vec<u8>, bool)> {
        if self.last_seq.is_some_and(|s| s.wrapping_add(1) != seq) {
            self.broken = true;
            self.in_fu = false;
        }
        self.last_seq = Some(seq);
        if let Some(&h) = payload.first() {
            match h & 0x1F {
                1..=23 => self.unit(payload),
                24 => {
                    let mut rest = &payload[1..];
                    while rest.len() >= 2 {
                        let n = u16::from_be_bytes([rest[0], rest[1]]) as usize;
                        if rest.len() < 2 + n {
                            break;
                        }
                        let unit = rest[2..2 + n].to_vec();
                        self.unit(&unit);
                        rest = &rest[2 + n..];
                    }
                }
                28 if payload.len() >= 2 => {
                    let fu = payload[1];
                    if fu & 0x80 != 0 {
                        self.fu.clear();
                        self.fu.push((h & 0xE0) | (fu & 0x1F));
                        self.in_fu = true;
                    }
                    if self.in_fu {
                        self.fu.extend_from_slice(&payload[2..]);
                        if fu & 0x40 != 0 {
                            self.in_fu = false;
                            let unit = std::mem::take(&mut self.fu);
                            self.unit(&unit);
                        }
                    }
                }
                _ => {}
            }
        }
        if !marker {
            return None;
        }
        let frame = std::mem::take(&mut self.frame);
        let (key, broken) = (std::mem::take(&mut self.key), std::mem::take(&mut self.broken));
        (!broken && !frame.is_empty()).then_some((frame, key))
    }
}

/// An RTCP picture loss indication from `sender` about `media` (RFC 4585 6.3.1).
pub fn pli(sender: u32, media: u32) -> [u8; 12] {
    let mut p = [0u8; 12];
    p[0] = 0x81; // V=2, FMT=1
    p[1] = 206; // PSFB
    p[2..4].copy_from_slice(&2u16.to_be_bytes());
    p[4..8].copy_from_slice(&sender.to_be_bytes());
    p[8..12].copy_from_slice(&media.to_be_bytes());
    p
}

/// Whether an RTCP packet (compound) asks for a key frame: PLI or FIR.
pub fn asks_keyframe(packet: &[u8]) -> bool {
    let mut rest = packet;
    while rest.len() >= 4 {
        let pt = rest[1];
        let fmt = rest[0] & 0x1F;
        if pt == 206 && (fmt == 1 || fmt == 4) {
            return true;
        }
        let len = (u16::from_be_bytes([rest[2], rest[3]]) as usize + 1) * 4;
        if len > rest.len() {
            break;
        }
        rest = &rest[len..];
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_go_out_in_pieces_and_come_back_whole() {
        let big: Vec<u8> = (0..5000u32).map(|i| (i * 7 % 251) as u8 + 1).collect();
        let mut frame = vec![0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80, 0, 0, 1, 0x65];
        frame.extend_from_slice(&big);
        let units = split_annexb(&frame);
        assert_eq!(units.len(), 3);
        assert_eq!(units[0], &[0x67, 0x42, 0xe0, 0x1f]);
        let packets = packetize(&frame, 1200);
        assert!(packets.len() >= 6 && packets.iter().all(|p| p.len() <= 1200));
        assert_eq!(packets[2][0] & 0x1F, 28, "the large unit in FU-A pieces");
        let mut d = Depacketizer::default();
        let mut got = None;
        for (i, p) in packets.iter().enumerate() {
            got = d.push(100 + i as u16, i + 1 == packets.len(), p);
        }
        let (whole, key) = got.unwrap();
        assert!(key, "SPS, PPS and an IDR: a key frame");
        let back = split_annexb(&whole);
        assert_eq!(back.len(), 3);
        assert_eq!(back[2].len(), 1 + big.len());
        assert_eq!(back[2][0], 0x65);
        // A lost piece: the frame is dropped, the next one comes through.
        let mut d = Depacketizer::default();
        let mut out = Vec::new();
        for (i, p) in packets.iter().enumerate().filter(|(i, _)| *i != 3) {
            out.extend(d.push(i as u16, i + 1 == packets.len(), p));
        }
        assert!(out.is_empty());
        assert_eq!(d.push(packets.len() as u16, true, &[0x41, 9, 9]).map(|(f, k)| (f.len(), k)), Some((7, false)));
        // STAP-A: two units in one packet.
        let mut d = Depacketizer::default();
        let (f, key) = d.push(1, true, &[24, 0, 2, 0x67, 1, 0, 2, 0x68, 2]).unwrap();
        assert_eq!((f, key), (vec![0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x68, 2], true));
    }

    #[test]
    fn the_video_section_and_key_frame_requests() {
        let sdp = "v=0\r\nc=IN IP4 10.0.0.9\r\nm=audio 4000 RTP/AVP 0\r\nm=video 4002 RTP/AVP 97 98 99\r\nc=IN IP4 10.0.0.10\r\na=rtpmap:97 VP8/90000\r\na=rtpmap:98 H264/90000\r\na=fmtp:98 profile-level-id=42e01f\r\na=rtpmap:99 H264/90000\r\na=fmtp:99 profile-level-id=42e01f; packetization-mode=1\r\na=rtcp-mux\r\n";
        let v = parse_video(sdp).unwrap();
        assert_eq!((v.port, v.pt, v.first, v.rtcp_mux, v.ip), (4002, Some(99), 97, true, Some("10.0.0.10".parse().unwrap())));
        assert_eq!(parse_video("m=video 4002 RTP/AVP 97\r\na=rtpmap:97 VP8/90000\r\n").unwrap().pt, None);
        assert!(parse_video("m=audio 4000 RTP/AVP 0\r\n").is_none());
        assert!(video_section(5002, 99).contains("a=rtpmap:99 H264/90000\r\n"));
        let p = pli(1, 2);
        assert!(asks_keyframe(&p));
        // A receiver report followed by a PLI (compound).
        let mut compound = vec![0x80, 201, 0, 1, 0, 0, 0, 1];
        compound.extend_from_slice(&p);
        assert!(asks_keyframe(&compound));
        assert!(!asks_keyframe(&[0x80, 201, 0, 1, 0, 0, 0, 1]));
    }
}
