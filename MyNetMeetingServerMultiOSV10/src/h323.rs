//! Room systems over H.323: call signalling (H.225.0, Q.931 messages on TCP, port 1720 by default)
//! both ways, H.245 in the same connection (tunnelled) or its own, and the media as a phone line's.
//!
//! A room system calls `<meeting code>*<passcode>` (as dialled digits, an H.323 ID, a URL ID or the
//! called number), or the server's address alone and answers the tones with its keypad. A host can
//! also call one into the meeting (`h323:alias@host`, `h323:host`, or `h323:alias` through the
//! gatekeeper, h323ras.rs).
//!
//! The media: with Fast Connect the channels proposed in the Setup are answered in Connect (or, on a
//! call this server places, its own proposals are answered); without it H.245 opens them: both sides
//! send their capabilities and a master/slave determination, then each opens the channels it sends
//! on (OpenLogicalChannel) and the other acknowledges with where it receives. The server takes G.711
//! sound both ways and H.264 video both ways; the call goes on as a phone line does (sip.rs `Line`):
//! the sound through the meeting's phone bridge, the camera to everyone, the active speaker back.
//!
//! H.245 also carries keypad keys (userInput: alphanumeric or signal), round-trip delay requests and
//! the end of the call (endSession). The messages are PER (per.rs) with the H.225.0/H.245 type table
//! (h323.json).

use crate::hub::Hub;
use crate::per::{hex, schema, unhex};
use crate::sip::{CallEvent, Dial, Hangup, Line, VideoLine};
use serde_json::{json, Value};
use std::io::{ErrorKind, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const H225_PROTOCOL: &str = "0.0.8.2250.0.4";
pub const H245_PROTOCOL: &str = "0.0.8.245.0.3";
pub const H264_CAPABILITY: &str = "0.0.8.241.0.0.1";
pub const UUI: &str = "H323-MESSAGES.H323_UserInformation";
pub const MSC: &str = "MULTIMEDIA-SYSTEM-CONTROL.MultimediaSystemControlMessage";
pub const OLC: &str = "MULTIMEDIA-SYSTEM-CONTROL.OpenLogicalChannel";

/// Q.931 message types.
pub mod kind {
    pub const ALERTING: u8 = 0x01;
    pub const CALL_PROCEEDING: u8 = 0x02;
    pub const PROGRESS: u8 = 0x03;
    pub const SETUP: u8 = 0x05;
    pub const CONNECT: u8 = 0x07;
    pub const RELEASE_COMPLETE: u8 = 0x5a;
    pub const FACILITY: u8 = 0x62;
    pub const NOTIFY: u8 = 0x6e;
    pub const STATUS_ENQUIRY: u8 = 0x75;
    pub const INFORMATION: u8 = 0x7b;
    pub const STATUS: u8 = 0x7d;
}

const IE_CAUSE: u8 = 0x08;
const IE_DISPLAY: u8 = 0x28;
const IE_CALL_STATE: u8 = 0x14;
const IE_CALLED: u8 = 0x70;
const IE_USER_USER: u8 = 0x7e;

/// One Q.931 message: the call reference (and whether the called side sent it), the type, the
/// information elements other than user-user, and the H.225.0 part (H323-UserInformation, decoded).
#[derive(Debug, Clone)]
pub struct Q931 {
    pub crv: u16,
    pub from_called: bool,
    pub kind: u8,
    pub ies: Vec<(u8, Vec<u8>)>,
    pub uu: Option<Value>,
}

impl Q931 {
    pub fn ie(&self, id: u8) -> Option<&[u8]> {
        self.ies.iter().find(|(i, _)| *i == id).map(|(_, v)| v.as_slice())
    }

    /// The message body (`setup`, `connect`, …) and what it holds.
    pub fn body(&self) -> Option<(&str, &Value)> {
        let b = self.uu.as_ref()?.pointer("/h323-uu-pdu/h323-message-body")?.as_object()?;
        b.iter().next().map(|(k, v)| (k.as_str(), v))
    }

    /// The H.245 messages tunnelled in this message.
    pub fn h245(&self) -> Vec<Value> {
        let list = self.uu.as_ref().and_then(|u| u.pointer("/h323-uu-pdu/h245Control")).and_then(|x| x.as_array()).cloned().unwrap_or_default();
        list.iter().filter_map(|h| h.as_str().and_then(|h| unhex(h).ok())).filter_map(|b| schema().decode(MSC, &b).ok()).collect()
    }
}

/// A Q.931 message (without the TPKT header).
pub fn parse_q931(b: &[u8]) -> Result<Q931, String> {
    if b.len() < 3 || b[0] != 0x08 {
        return Err("q931.discriminator".into());
    }
    let crl = (b[1] & 0x0f) as usize;
    if crl > 2 || b.len() < 3 + crl {
        return Err("q931.callReference".into());
    }
    let mut crv = 0u16;
    let mut from_called = false;
    for (i, x) in b[2..2 + crl].iter().enumerate() {
        let x = if i == 0 {
            from_called = x & 0x80 != 0;
            x & 0x7f
        } else {
            *x
        };
        crv = (crv << 8) | u16::from(x);
    }
    let kind = b[2 + crl];
    let mut i = 3 + crl;
    let mut ies = Vec::new();
    let mut uu = None;
    while i < b.len() {
        let id = b[i];
        if id & 0x80 != 0 {
            i += 1; // a single-octet element (shift, more data, …)
            continue;
        }
        if id == IE_USER_USER {
            let len = usize::from(u16::from_be_bytes([*b.get(i + 1).ok_or("q931.short")?, *b.get(i + 2).ok_or("q931.short")?]));
            let content = b.get(i + 3..i + 3 + len).ok_or("q931.short")?;
            if content.len() > 1 {
                uu = Some(schema().decode(UUI, &content[1..]).map_err(|e| format!("h225: {e}"))?);
            }
            i += 3 + len;
            continue;
        }
        let len = usize::from(*b.get(i + 1).ok_or("q931.short")?);
        ies.push((id, b.get(i + 2..i + 2 + len).ok_or("q931.short")?.to_vec()));
        i += 2 + len;
    }
    Ok(Q931 { crv, from_called, kind, ies, uu })
}

/// A Q.931 message in its TPKT (RFC 1006) header.
pub fn build_q931(crv: u16, from_called: bool, kind: u8, ies: &[(u8, Vec<u8>)], uu: Option<&Value>) -> Result<Vec<u8>, String> {
    let mut m = vec![0x08, 0x02, ((crv >> 8) as u8 & 0x7f) | if from_called { 0x80 } else { 0 }, crv as u8, kind];
    let mut ies = ies.to_vec();
    ies.sort_by_key(|(id, _)| *id);
    for (id, v) in ies {
        m.push(id);
        m.push(v.len().min(255) as u8);
        m.extend_from_slice(&v[..v.len().min(255)]);
    }
    if let Some(uu) = uu {
        let per = schema().encode(UUI, uu)?;
        let len = per.len() + 1;
        m.push(IE_USER_USER);
        m.extend_from_slice(&(len as u16).to_be_bytes());
        m.push(0x05); // X.208/X.209 coded user information
        m.extend_from_slice(&per);
    }
    let mut out = vec![0x03, 0x00];
    out.extend_from_slice(&((m.len() + 4) as u16).to_be_bytes());
    out.extend(m);
    Ok(out)
}

/// The H.225.0 part of a message: the body and, tunnelled, H.245 messages.
pub fn uu(body: &str, value: Value, h245: &[Value]) -> Result<Value, String> {
    uu_with(body, value, h245, true)
}

/// The same, saying whether H.245 goes in the call signalling (tunnelled) or its own connection.
pub fn uu_with(body: &str, value: Value, h245: &[Value], tunnelling: bool) -> Result<Value, String> {
    let mut pdu = json!({ "h323-message-body": { body: value }, "h245Tunnelling": tunnelling });
    if !h245.is_empty() {
        let list: Result<Vec<Value>, String> = h245.iter().map(|m| schema().encode(MSC, m).map(|b| Value::from(hex(&b)))).collect();
        pdu["h245Control"] = Value::Array(list?);
    }
    Ok(json!({ "h323-uu-pdu": pdu }))
}

/// What this server says it is.
pub fn endpoint() -> Value {
    json!({
        "vendor": { "vendor": { "t35CountryCode": 181, "t35Extension": 0, "manufacturerCode": 0x4d4e }, "productId": hex(b"MyNetMeetingServer"), "versionId": hex(crate::hub::VERSION.as_bytes()) },
        "terminal": {}, "mc": false, "undefinedNode": false,
    })
}

// ───────── addresses in H.245 and H.225.0

fn ip_of(b: &[u8]) -> Option<IpAddr> {
    match b.len() {
        4 => Some(IpAddr::from(<[u8; 4]>::try_from(b).ok()?)),
        16 => Some(IpAddr::from(<[u8; 16]>::try_from(b).ok()?)),
        _ => None,
    }
}

pub fn h245_address(a: SocketAddr) -> Value {
    match a.ip() {
        IpAddr::V4(ip) => json!({ "unicastAddress": { "iPAddress": { "network": hex(&ip.octets()), "tsapIdentifier": a.port() } } }),
        IpAddr::V6(ip) => json!({ "unicastAddress": { "iP6Address": { "network": hex(&ip.octets()), "tsapIdentifier": a.port() } } }),
    }
}

pub fn from_h245_address(v: &Value) -> Option<SocketAddr> {
    let u = v.get("unicastAddress")?;
    let x = u.get("iPAddress").or_else(|| u.get("iP6Address"))?;
    let ip = ip_of(&unhex(x.get("network")?.as_str()?).ok()?)?;
    Some(SocketAddr::new(ip, u16::try_from(x.get("tsapIdentifier")?.as_u64()?).ok()?))
}

/// A call signalling, RAS or H.245 address in H.225.0 (TransportAddress).
pub fn h225_address(a: SocketAddr) -> Value {
    match a.ip() {
        IpAddr::V4(ip) => json!({ "ipAddress": { "ip": hex(&ip.octets()), "port": a.port() } }),
        IpAddr::V6(ip) => json!({ "ip6Address": { "ip": hex(&ip.octets()), "port": a.port() } }),
    }
}

pub fn from_h225_address(v: &Value) -> Option<SocketAddr> {
    let x = v.get("ipAddress").or_else(|| v.get("ip6Address"))?;
    let ip = ip_of(&unhex(x.get("ip")?.as_str()?).ok()?)?;
    Some(SocketAddr::new(ip, u16::try_from(x.get("port")?.as_u64()?).ok()?))
}

/// host, host:port, [v6] or [v6]:port, with the port given when none is.
pub fn resolve(host: &str, default_port: u16) -> Option<SocketAddr> {
    use std::net::ToSocketAddrs;
    let s = host.trim();
    if s.is_empty() {
        return None;
    }
    let has_port = if s.starts_with('[') { s.contains("]:") } else { s.matches(':').count() == 1 };
    let with_port = if has_port { s.to_string() } else if s.contains(':') && !s.starts_with('[') { format!("[{s}]:{default_port}") } else { format!("{s}:{default_port}") };
    with_port.to_socket_addrs().ok()?.next()
}

// ───────── Fast Connect

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Codec {
    Pcmu,
    Pcma,
    H264,
}

impl Codec {
    /// The RTP payload type of G.711 (H.264's is dynamic).
    pub fn pt(self) -> u8 {
        if self == Codec::Pcma {
            8
        } else {
            0
        }
    }

    fn data_type(self) -> Value {
        match self {
            Codec::Pcmu => json!({ "audioData": { "g711Ulaw64k": 20 } }),
            Codec::Pcma => json!({ "audioData": { "g711Alaw64k": 20 } }),
            Codec::H264 => json!({ "videoData": { "genericVideoCapability": h264_capability() } }),
        }
    }
}

/// One channel proposed (fastStart) or opened (H.245): whether the side that wrote it sends on it,
/// its codec, its H.225.0 numbers and addresses, and the structure itself (for the answer).
#[derive(Debug, Clone)]
pub struct Proposal {
    pub caller_sends: bool,
    pub codec: Codec,
    pub session: i64,
    pub media: Option<SocketAddr>,
    pub control: Option<SocketAddr>,
    pub payload_type: Option<u8>,
    pub olc: Value,
}

fn codec_of(data: &Value) -> Option<Codec> {
    if let Some(a) = data.get("audioData") {
        if a.get("g711Ulaw64k").is_some() {
            return Some(Codec::Pcmu);
        }
        if a.get("g711Alaw64k").is_some() {
            return Some(Codec::Pcma);
        }
        return None;
    }
    let g = data.pointer("/videoData/genericVideoCapability")?;
    (g.pointer("/capabilityIdentifier/standard").and_then(|x| x.as_str()) == Some(H264_CAPABILITY)).then_some(Codec::H264)
}

/// An OpenLogicalChannel this server can take.
pub fn proposal(olc: Value) -> Option<Proposal> {
    let forward = &olc["forwardLogicalChannelParameters"];
    let reverse = olc.get("reverseLogicalChannelParameters");
    let (caller_sends, params) = match reverse {
        Some(r) if forward.pointer("/dataType/nullData").is_some() => (false, r),
        _ => (true, forward),
    };
    let codec = codec_of(&params["dataType"])?;
    let h2250 = params.pointer("/multiplexParameters/h2250LogicalChannelParameters")?;
    Some(Proposal {
        caller_sends,
        codec,
        session: h2250["sessionID"].as_i64().unwrap_or(0),
        media: h2250.get("mediaChannel").and_then(from_h245_address),
        control: h2250.get("mediaControlChannel").and_then(from_h245_address),
        payload_type: h2250["dynamicRTPPayloadType"].as_u64().and_then(|p| u8::try_from(p).ok()),
        olc: olc.clone(),
    })
}

/// The proposals of a fastStart (PER-encoded OpenLogicalChannel structures) this server can take.
pub fn proposals(fast_start: &[Value]) -> Vec<Proposal> {
    fast_start.iter().filter_map(|item| item.as_str().and_then(|h| unhex(h).ok())).filter_map(|b| schema().decode(OLC, &b).ok()).filter_map(proposal).collect()
}

/// The sound and video this server takes from the proposals (the caller's order wins).
pub struct Chosen {
    pub audio_in: Proposal,
    pub audio_out: Proposal,
    pub video_in: Option<Proposal>,
    pub video_out: Option<Proposal>,
}

pub fn choose(list: &[Proposal]) -> Option<Chosen> {
    let audio_in = list.iter().find(|p| p.caller_sends && p.codec != Codec::H264 && list.iter().any(|q| !q.caller_sends && q.codec == p.codec && q.media.is_some()))?;
    let audio_out = list.iter().find(|q| !q.caller_sends && q.codec == audio_in.codec && q.media.is_some())?;
    let video_out = list.iter().find(|q| !q.caller_sends && q.codec == Codec::H264 && q.media.is_some()).cloned();
    let video_in = list.iter().find(|p| p.caller_sends && p.codec == Codec::H264).cloned();
    Some(Chosen { audio_in: audio_in.clone(), audio_out: audio_out.clone(), video_in, video_out })
}

/// The answer to an accepted proposal: where this side receives (the caller's sending channels),
/// this side's channel number and control address (the caller's receiving channels).
pub fn answer(p: &Proposal, here: SocketAddr, number: i64) -> Result<Vec<u8>, String> {
    let mut olc = p.olc.clone();
    if p.caller_sends {
        let h = olc.pointer_mut("/forwardLogicalChannelParameters/multiplexParameters/h2250LogicalChannelParameters").ok_or("olc.params")?;
        h["mediaChannel"] = h245_address(here);
        h["mediaControlChannel"] = h245_address(here);
    } else {
        olc["forwardLogicalChannelNumber"] = Value::from(number);
        let h = olc.pointer_mut("/reverseLogicalChannelParameters/multiplexParameters/h2250LogicalChannelParameters").ok_or("olc.params")?;
        h["mediaControlChannel"] = h245_address(here);
    }
    schema().encode(OLC, &olc)
}

/// What this side proposes when it calls: G.711 µ-law and A-law both ways and, with a video
/// address, H.264 both ways (payload type `pt`): where it receives media and RTCP.
pub fn offer(audio: SocketAddr, audio_control: SocketAddr, video: Option<(SocketAddr, SocketAddr, u8)>) -> Result<Vec<Value>, String> {
    let h2250 = |session: i64, media: Option<SocketAddr>, control: SocketAddr, pt: Option<u8>| {
        let mut h = json!({ "sessionID": session, "mediaControlChannel": h245_address(control) });
        if let Some(m) = media {
            h["mediaChannel"] = h245_address(m);
        }
        if let Some(p) = pt {
            h["dynamicRTPPayloadType"] = Value::from(p);
        }
        json!({ "h2250LogicalChannelParameters": h })
    };
    let sends = |n: i64, c: Codec, session: i64, control: SocketAddr, pt: Option<u8>| json!({ "forwardLogicalChannelNumber": n, "forwardLogicalChannelParameters": { "dataType": c.data_type(), "multiplexParameters": h2250(session, None, control, pt) } });
    let receives = |n: i64, c: Codec, session: i64, media: SocketAddr, control: SocketAddr, pt: Option<u8>| json!({ "forwardLogicalChannelNumber": n, "forwardLogicalChannelParameters": { "dataType": { "nullData": null }, "multiplexParameters": { "none": null } }, "reverseLogicalChannelParameters": { "dataType": c.data_type(), "multiplexParameters": h2250(session, Some(media), control, pt) } });
    let mut list = vec![
        receives(1, Codec::Pcmu, 1, audio, audio_control, None),
        receives(2, Codec::Pcma, 1, audio, audio_control, None),
        sends(3, Codec::Pcmu, 1, audio_control, None),
        sends(4, Codec::Pcma, 1, audio_control, None),
    ];
    if let Some((v, vc, pt)) = video {
        list.push(receives(5, Codec::H264, 2, v, vc, Some(pt)));
        list.push(sends(6, Codec::H264, 2, vc, Some(pt)));
    }
    list.iter().map(|o| schema().encode(OLC, o).map(|b| Value::from(hex(&b)))).collect()
}

/// The media both sides agreed on, however they did.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Agreed {
    /// Where this side sends sound, and in which codec.
    pub audio_out: Option<(SocketAddr, Codec)>,
    /// The codec of the sound that comes.
    pub audio_in: Option<Codec>,
    /// Where this side sends video (RTP, the receiver's RTCP) and its payload type.
    pub video_out: Option<(SocketAddr, Option<SocketAddr>, u8)>,
    /// The payload type of the video that comes, and where its sender takes RTCP.
    pub video_in: Option<(u8, Option<SocketAddr>)>,
}

impl Agreed {
    /// From the proposals this side (the called side) accepted.
    pub fn from_chosen(c: &Chosen) -> Agreed {
        let mut a = Agreed { audio_out: c.audio_out.media.map(|m| (m, c.audio_out.codec)), audio_in: Some(c.audio_in.codec), ..Default::default() };
        if let (Some(vin), Some(vout)) = (&c.video_in, &c.video_out) {
            a.video_out = vout.media.map(|m| (m, vout.control, vout.payload_type.unwrap_or(96)));
            a.video_in = Some((vin.payload_type.unwrap_or(96), vin.control));
        }
        a
    }

    /// From the answers to this side's proposals (a call it placed): the channels it sends on now
    /// carry where the other side receives; those it receives on, what the other side sends.
    pub fn from_answers(list: &[Proposal]) -> Agreed {
        let mut a = Agreed::default();
        for p in list {
            match (p.caller_sends, p.codec) {
                (true, Codec::H264) => {
                    if let (Some(m), None) = (p.media, a.video_out) {
                        a.video_out = Some((m, p.control, p.payload_type.unwrap_or(96)));
                    }
                }
                (true, c) => {
                    if let (Some(m), None) = (p.media, a.audio_out) {
                        a.audio_out = Some((m, c));
                    }
                }
                (false, Codec::H264) => a.video_in = a.video_in.or(Some((p.payload_type.unwrap_or(96), p.control))),
                (false, c) => a.audio_in = a.audio_in.or(Some(c)),
            }
        }
        a
    }
}

// ───────── H.245

pub fn capabilities(seq: i64) -> Value {
    let mp = json!({ "multicastCapability": false, "multiUniCastConference": false, "mediaDistributionCapability": [{ "centralizedControl": false, "distributedControl": false, "centralizedAudio": false, "distributedAudio": false, "centralizedVideo": false, "distributedVideo": false }] });
    json!({ "request": { "terminalCapabilitySet": {
        "sequenceNumber": seq,
        "protocolIdentifier": H245_PROTOCOL,
        "multiplexCapability": { "h2250Capability": {
            "maximumAudioDelayJitter": 60, "receiveMultipointCapability": mp, "transmitMultipointCapability": mp, "receiveAndTransmitMultipointCapability": mp,
            "mcCapability": { "centralizedConferenceMC": false, "decentralizedConferenceMC": false },
            "rtcpVideoControlCapability": false, "mediaPacketizationCapability": { "h261aVideoPacketization": false },
            "logicalChannelSwitchingCapability": false, "t120DynamicPortCapability": false,
        } },
        "capabilityTable": [
            { "capabilityTableEntryNumber": 1, "capability": { "receiveAudioCapability": { "g711Ulaw64k": 20 } } },
            { "capabilityTableEntryNumber": 2, "capability": { "receiveAudioCapability": { "g711Alaw64k": 20 } } },
            { "capabilityTableEntryNumber": 3, "capability": { "receiveVideoCapability": { "genericVideoCapability": h264_capability() } } },
            { "capabilityTableEntryNumber": 4, "capability": { "receiveUserInputCapability": { "dtmf": null } } },
            { "capabilityTableEntryNumber": 5, "capability": { "receiveUserInputCapability": { "basicString": null } } },
        ],
        "capabilityDescriptors": [{ "capabilityDescriptorNumber": 0, "simultaneousCapabilities": [[1, 2], [3], [4, 5]] }],
    } } })
}

/// H.264 (H.241): Constrained Baseline, level 3.1, 2 Mbit/s.
pub fn h264_capability() -> Value {
    json!({
        "capabilityIdentifier": { "standard": H264_CAPABILITY }, "maxBitRate": 20000,
        "collapsing": [
            { "parameterIdentifier": { "standard": 41 }, "parameterValue": { "booleanArray": 64 } },
            { "parameterIdentifier": { "standard": 42 }, "parameterValue": { "unsignedMin": 71 } },
        ],
    })
}

/// H.245 for one call: the capability exchange, the master/slave determination, the logical
/// channels (when Fast Connect did not open them), keypad keys and the end of the session.
#[derive(Debug)]
pub struct Negotiation {
    pub agreed: Agreed,
    audio_here: SocketAddr,
    video_here: Option<SocketAddr>,
    /// The media came by Fast Connect: no channels to open, and none taken.
    pub fast: bool,
    /// The sound and video the other side receives (its capabilities), and when they came.
    their_audio: Option<Codec>,
    their_video: bool,
    /// The other side refused this side's video channel.
    video_refused: bool,
    caps_at: Option<Instant>,
    msd_done: bool,
    acked_msd: bool,
    sdn: u32,
    opened: bool,
    /// The channels this side opened, not acknowledged yet.
    opening: Vec<(i64, Codec)>,
    pub keys: Vec<char>,
    pub end: bool,
}

/// This side's terminal type in the master/slave determination: below every terminal's (50): the
/// room system decides.
pub const TERMINAL_TYPE: i64 = 40;

impl Negotiation {
    pub fn new(audio_here: SocketAddr, video_here: Option<SocketAddr>, fast: bool) -> Negotiation {
        Negotiation {
            agreed: Agreed::default(),
            audio_here,
            video_here,
            fast,
            their_audio: None,
            their_video: false,
            video_refused: false,
            caps_at: None,
            msd_done: false,
            acked_msd: false,
            sdn: rand::random::<u32>() & 0xff_ffff,
            opened: false,
            opening: Vec::new(),
            keys: Vec::new(),
            end: false,
        }
    }

    /// The first messages: this side's capabilities and master/slave determination.
    pub fn hello(&self) -> Vec<Value> {
        vec![capabilities(1), json!({ "request": { "masterSlaveDetermination": { "terminalType": TERMINAL_TYPE, "statusDeterminationNumber": self.sdn } } })]
    }

    /// The video the other side can take, and this side can send.
    fn video_expected(&self) -> bool {
        !self.fast && self.their_video && !self.video_refused && self.video_here.is_some()
    }

    /// Everything expected is open (or Fast Connect agreed): the line can start.
    pub fn complete(&self) -> bool {
        self.agreed.audio_out.is_some() && self.agreed.audio_in.is_some() && (!self.video_expected() || self.agreed.video_out.is_some())
    }

    /// The answers to one message.
    pub fn on(&mut self, m: &Value) -> Vec<Value> {
        let mut out = Vec::new();
        if let Some(req) = m.get("request") {
            if let Some(tcs) = req.get("terminalCapabilitySet") {
                out.push(json!({ "response": { "terminalCapabilitySetAck": { "sequenceNumber": tcs["sequenceNumber"].as_i64().unwrap_or(0) } } }));
                self.take_capabilities(tcs);
            } else if req.get("masterSlaveDetermination").is_some() {
                // This side's terminal type is the lowest: the other side is master.
                out.push(json!({ "response": { "masterSlaveDeterminationAck": { "decision": { "master": null } } } }));
                self.acked_msd = true;
                self.msd_done = true;
            } else if let Some(rt) = req.get("roundTripDelayRequest") {
                out.push(json!({ "response": { "roundTripDelayResponse": { "sequenceNumber": rt["sequenceNumber"].as_i64().unwrap_or(0) } } }));
            } else if let Some(olc) = req.get("openLogicalChannel") {
                out.push(self.open_from_them(olc));
            } else if let Some(c) = req.get("closeLogicalChannel") {
                out.push(json!({ "response": { "closeLogicalChannelAck": { "forwardLogicalChannelNumber": c["forwardLogicalChannelNumber"].as_i64().unwrap_or(1) } } }));
            } else if let Some(c) = req.get("requestChannelClose") {
                out.push(json!({ "response": { "requestChannelCloseAck": { "forwardLogicalChannelNumber": c["forwardLogicalChannelNumber"].as_i64().unwrap_or(1) } } }));
            }
        } else if let Some(res) = m.get("response") {
            if let Some(ack) = res.get("masterSlaveDeterminationAck") {
                self.msd_done = true;
                if !self.acked_msd {
                    // The determination this side started ends with its own acknowledgement.
                    self.acked_msd = true;
                    let mine_master = ack.pointer("/decision/master").is_some();
                    let theirs = if mine_master { json!({ "slave": null }) } else { json!({ "master": null }) };
                    out.push(json!({ "response": { "masterSlaveDeterminationAck": { "decision": theirs } } }));
                }
            } else if res.get("masterSlaveDeterminationReject").is_some() {
                self.msd_done = true;
            } else if let Some(ack) = res.get("openLogicalChannelAck") {
                let n = ack["forwardLogicalChannelNumber"].as_i64().unwrap_or(0);
                if let Some(i) = self.opening.iter().position(|(k, _)| *k == n) {
                    let (_, codec) = self.opening.remove(i);
                    let p = ack.pointer("/forwardMultiplexAckParameters/h2250LogicalChannelAckParameters");
                    let media = p.and_then(|p| p.get("mediaChannel")).and_then(from_h245_address);
                    let control = p.and_then(|p| p.get("mediaControlChannel")).and_then(from_h245_address);
                    match (codec, media) {
                        (Codec::H264, Some(m)) => self.agreed.video_out = Some((m, control, 96)),
                        (c, Some(m)) => self.agreed.audio_out = Some((m, c)),
                        _ => {}
                    }
                }
            } else if let Some(rej) = res.get("openLogicalChannelReject") {
                let n = rej["forwardLogicalChannelNumber"].as_i64().unwrap_or(0);
                if let Some(i) = self.opening.iter().position(|(k, _)| *k == n) {
                    // Sound refused in one G.711: the other, once.
                    match self.opening.remove(i) {
                        (_, Codec::Pcmu) => out.push(self.open(103, Codec::Pcma)),
                        (_, Codec::H264) => self.video_refused = true,
                        _ => {}
                    }
                }
            }
        } else if let Some(ui) = m.pointer("/indication/userInput") {
            let text = ui.get("alphanumeric").and_then(|x| x.as_str()).or_else(|| ui.pointer("/signal/signalType").and_then(|x| x.as_str())).unwrap_or("");
            self.keys.extend(text.chars().filter(|c| c.is_ascii_digit() || *c == '*' || *c == '#'));
        } else if m.pointer("/command/endSessionCommand").is_some() {
            self.end = true;
        }
        out
    }

    fn take_capabilities(&mut self, tcs: &Value) {
        let Some(table) = tcs["capabilityTable"].as_array().filter(|t| !t.is_empty()) else { return };
        let (mut ulaw, mut alaw, mut video) = (false, false, false);
        for e in table {
            let Some(cap) = e.get("capability") else { continue };
            if let Some(a) = cap.get("receiveAudioCapability").or_else(|| cap.get("receiveAndTransmitAudioCapability")) {
                ulaw |= a.get("g711Ulaw64k").is_some();
                alaw |= a.get("g711Alaw64k").is_some();
            }
            if let Some(v) = cap.get("receiveVideoCapability").or_else(|| cap.get("receiveAndTransmitVideoCapability")) {
                video |= codec_of(&json!({ "videoData": v })) == Some(Codec::H264);
            }
        }
        self.their_audio = if ulaw { Some(Codec::Pcmu) } else if alaw { Some(Codec::Pcma) } else { None };
        self.their_video = video;
        self.caps_at.get_or_insert_with(Instant::now);
    }

    /// A channel the other side opens toward this one: sound or video it takes, with where it
    /// receives; anything else (and everything after Fast Connect) refused.
    fn open_from_them(&mut self, olc: &Value) -> Value {
        let n = olc["forwardLogicalChannelNumber"].as_i64().unwrap_or(1);
        let reject = |cause: &str| json!({ "response": { "openLogicalChannelReject": { "forwardLogicalChannelNumber": n, "cause": { cause: null } } } });
        if self.fast {
            return reject("unspecified");
        }
        let Some(p) = proposal(olc.clone()).filter(|p| p.caller_sends) else { return reject("dataTypeNotSupported") };
        let here = match p.codec {
            Codec::H264 => match self.video_here {
                Some(v) => {
                    self.agreed.video_in = Some((p.payload_type.unwrap_or(96), p.control));
                    v
                }
                None => return reject("dataTypeNotSupported"),
            },
            c => {
                self.agreed.audio_in = Some(c);
                self.audio_here
            }
        };
        let mut params = json!({ "sessionID": p.session.clamp(1, 255), "mediaChannel": h245_address(here), "mediaControlChannel": h245_address(here) });
        if let Some(pt) = p.payload_type {
            params["dynamicRTPPayloadType"] = Value::from(pt);
        }
        json!({ "response": { "openLogicalChannelAck": { "forwardLogicalChannelNumber": n, "forwardMultiplexAckParameters": { "h2250LogicalChannelAckParameters": params } } } })
    }

    /// A channel this side sends on.
    fn open(&mut self, n: i64, codec: Codec) -> Value {
        self.opening.push((n, codec));
        let (session, control) = if codec == Codec::H264 { (2, self.video_here.unwrap_or(self.audio_here)) } else { (1, self.audio_here) };
        let mut h = json!({ "sessionID": session, "mediaControlChannel": h245_address(control), "silenceSuppression": false });
        if codec == Codec::H264 {
            h["dynamicRTPPayloadType"] = Value::from(96);
        }
        json!({ "request": { "openLogicalChannel": { "forwardLogicalChannelNumber": n, "forwardLogicalChannelParameters": { "dataType": codec.data_type(), "multiplexParameters": { "h2250LogicalChannelParameters": h } } } } })
    }

    /// What is due now: once the other side's capabilities are known and the determination is over
    /// (or two seconds have passed), the channels this side sends on.
    pub fn tick(&mut self) -> Vec<Value> {
        let Some(at) = self.caps_at else { return Vec::new() };
        if self.fast || self.opened || !(self.msd_done || at.elapsed() >= Duration::from_secs(2)) {
            return Vec::new();
        }
        self.opened = true;
        let mut out = Vec::new();
        if let Some(c) = self.their_audio {
            out.push(self.open(101, c));
        }
        if self.video_expected() {
            out.push(self.open(102, Codec::H264));
        }
        out
    }
}

// ───────── a call

/// The meeting code and passcode the caller dialled, and the caller's name.
pub fn plan_and_name(setup: &Value, q: &Q931) -> (Option<String>, Option<String>, String) {
    let alias_text = |a: &Value| -> Option<String> {
        a.get("dialledDigits").or_else(|| a.get("h323-ID")).or_else(|| a.get("url-ID")).or_else(|| a.get("email-ID")).and_then(|x| x.as_str()).map(String::from)
    };
    let mut wanted: Vec<String> = setup["destinationAddress"].as_array().map(|l| l.iter().filter_map(alias_text).collect()).unwrap_or_default();
    if let Some(called) = q.ie(IE_CALLED) {
        // The first octet (and the next, when its top bit is clear) says the number's type.
        let skip = if called.first().is_some_and(|b| b & 0x80 == 0) { 2 } else { 1 };
        wanted.push(String::from_utf8_lossy(called.get(skip..).unwrap_or_default()).into_owned());
    }
    let mut plan = (None, None);
    for w in &wanted {
        // "h323:1234567890*42@host" and "1234567890*42" alike.
        let user = w.trim_start_matches("h323:").trim_start_matches("sip:").split('@').next().unwrap_or("");
        let p = crate::sip::plan_of(user);
        if p.0.is_some() {
            plan = p;
            break;
        }
    }
    let sources: Vec<Value> = setup["sourceAddress"].as_array().cloned().unwrap_or_default();
    let named = sources.iter().find_map(|a| a.get("h323-ID").and_then(|x| x.as_str()).map(String::from));
    let display = q.ie(IE_DISPLAY).map(|d| String::from_utf8_lossy(d).trim().to_string()).filter(|d| !d.is_empty());
    let digits = sources.iter().find_map(|a| a.get("dialledDigits").and_then(|x| x.as_str()).map(String::from));
    let name = named.or(display).map(|n| n.chars().take(40).collect()).unwrap_or_else(|| match digits {
        Some(d) if d.len() >= 4 => format!("Room ···{}", &d[d.len() - 4..]),
        _ => "Room system".into(),
    });
    (plan.0, plan.1, name)
}

/// Reads whole TPKT packets from the signalling connection.
struct Frames {
    buf: Vec<u8>,
}

impl Frames {
    fn next(&mut self, s: &mut TcpStream) -> Result<Option<Vec<u8>>, ()> {
        loop {
            if self.buf.len() >= 4 {
                if self.buf[0] != 3 {
                    return Err(());
                }
                let len = usize::from(u16::from_be_bytes([self.buf[2], self.buf[3]]));
                if len < 4 {
                    return Err(());
                }
                if self.buf.len() >= len {
                    let frame = self.buf[4..len].to_vec();
                    self.buf.drain(..len);
                    return Ok(Some(frame));
                }
            }
            let mut chunk = [0u8; 4096];
            match crate::wait::read(s, &mut chunk) {
                Ok(0) => return Err(()),
                Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => return Ok(None),
                Err(_) => return Err(()),
            }
        }
    }
}

/// Accepts calls, and places those the hosts ask for, until the server's sockets change
/// (`generation`); calls under way go on.
pub fn run_h323(hub: Arc<Hub>, listener: TcpListener, generation: u64) {
    let _ = listener.set_nonblocking(true);
    let (dial_tx, dial_rx) = channel::<Dial>();
    *hub.h323_dial.lock().unwrap() = Some(dial_tx);
    while hub.generation.load(Ordering::SeqCst) == generation {
        while let Ok(d) = dial_rx.try_recv() {
            let h = hub.clone();
            std::thread::spawn(move || dial(&h, d));
        }
        match listener.accept() {
            Ok((stream, from)) => {
                let _ = stream.set_nonblocking(false);
                let h = hub.clone();
                std::thread::spawn(move || {
                    if let Err(e) = call(&h, stream) {
                        h.log.warn(format!("H.323 call from {from}: {e}"));
                    }
                });
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}

/// The address the other side sends media to: behind NAT, the public one of the settings.
fn public_ip(hub: &Hub, local: IpAddr) -> IpAddr {
    hub.cfg().sip_address.parse().ok().filter(|a: &IpAddr| a.is_ipv4() == local.is_ipv4()).unwrap_or(local)
}

/// The sound socket and, when there is one free, the video socket.
fn media_sockets(hub: &Hub, local: IpAddr) -> Result<(UdpSocket, Option<UdpSocket>), String> {
    let cfg = hub.cfg();
    let rtp = crate::sip::rtp_socket(local, cfg.rtp_port_min, cfg.rtp_port_max).map_err(|e| e.to_string())?;
    let video = crate::sip::rtp_socket(local, cfg.rtp_port_min, cfg.rtp_port_max).ok();
    Ok((rtp, video))
}

fn port_of(s: &UdpSocket) -> u16 {
    s.local_addr().map(|a| a.port()).unwrap_or(0)
}

fn tpkt(payload: &[u8]) -> Vec<u8> {
    let mut out = vec![0x03, 0x00];
    out.extend_from_slice(&((payload.len() + 4) as u16).to_be_bytes());
    out.extend_from_slice(payload);
    out
}

fn body_reason(v: &Value) -> String {
    v.get("reason").and_then(|r| r.as_object()).and_then(|o| o.keys().next().cloned()).unwrap_or_default()
}

/// How a call this side placed was turned down: the dial state and why.
pub fn release_state(q: &Q931) -> (&'static str, String) {
    let cause = q.ie(IE_CAUSE).and_then(|c| c.get(1)).map(|b| b & 0x7f);
    let reason = q.body().map(|(_, b)| body_reason(b)).unwrap_or_default();
    let state = match (cause, reason.as_str()) {
        (Some(17), _) | (_, "inConf") | (_, "adaptiveBusy") => "busy",
        (Some(21), _) | (_, "destinationRejection") => "declined",
        (Some(18 | 19), _) => "noAnswer",
        _ => "failed",
    };
    let why = if !reason.is_empty() { reason } else { cause.map(|c| format!("cause {c}")).unwrap_or_default() };
    (state, why)
}

/// "h323:alias@host[:port]", "h323:host[:port]" or "h323:alias" (through the gatekeeper): the alias
/// and the host.
pub fn dial_target(number: &str) -> Option<(Option<String>, Option<String>)> {
    let n = number.trim();
    let n = n.get(..5).filter(|p| p.eq_ignore_ascii_case("h323:")).map(|_| n[5..].trim())?;
    let alias_ok = |a: &str| !a.is_empty() && a.len() <= 64 && a.chars().all(|c| c.is_ascii_alphanumeric() || "+*#._- ".contains(c));
    if let Some((a, h)) = n.rsplit_once('@') {
        return (alias_ok(a) && crate::sip::valid_host_port(h)).then(|| (Some(a.to_string()), Some(h.to_string())));
    }
    let hostlike = n == "localhost" || n.contains('.') || n.contains(':') || n.starts_with('[');
    if hostlike && crate::sip::valid_host_port(n) {
        return Some((None, Some(n.to_string())));
    }
    alias_ok(n).then(|| (Some(n.to_string()), None))
}

/// One call after Setup: the signalling connection, where H.245 goes, the media negotiation, and
/// the phone line once the media are known.
struct Session {
    hub: Arc<Hub>,
    s: TcpStream,
    frames: Frames,
    crv: u16,
    /// This side was called (its messages carry the call reference flag).
    called: bool,
    call_id: Value,
    conference: Value,
    tunnel: bool,
    h245: Option<(TcpStream, Frames)>,
    h245_listener: Option<TcpListener>,
    /// H.245 messages waiting for their own connection.
    waiting: Vec<Value>,
    neg: Negotiation,
    rtp: Option<UdpSocket>,
    vsock: Option<UdpSocket>,
}

/// What the line needs to join: the meeting, the name, the address, the host's dial key.
struct Joining {
    code: Option<String>,
    pass: Option<String>,
    name: String,
    address: String,
    dial_key: String,
}

impl Session {
    fn q931(&mut self, kind: u8, ies: &[(u8, Vec<u8>)], body: &str, value: Value, h245: &[Value]) -> Result<(), String> {
        let msg = build_q931(self.crv, self.called, kind, ies, Some(&uu_with(body, value, h245, self.tunnel)?))?;
        self.s.write_all(&msg).map_err(|e| e.to_string())
    }

    fn release(&mut self, reason: &str, cause: u8) {
        let v = json!({ "protocolIdentifier": H225_PROTOCOL, "reason": { reason: null }, "callIdentifier": { "guid": self.call_id } });
        let _ = self.q931(kind::RELEASE_COMPLETE, &[(IE_CAUSE, vec![0x80, 0x80 | cause])], "releaseComplete", v, &[]);
    }

    /// H.245 messages: in their own connection, tunnelled in a Facility, or (no connection yet)
    /// kept for when it opens.
    fn h245_send(&mut self, msgs: Vec<Value>) {
        if msgs.is_empty() {
            return;
        }
        if let Some((st, _)) = self.h245.as_mut() {
            for m in &msgs {
                if let Ok(b) = schema().encode(MSC, m) {
                    let _ = st.write_all(&tpkt(&b));
                }
            }
        } else if self.tunnel {
            let _ = self.q931(kind::FACILITY, &[], "empty", Value::Null, &msgs);
        } else {
            self.waiting.extend(msgs);
        }
    }

    /// The H.245 connection opened: this side's first messages, then those that waited.
    fn h245_opened(&mut self, st: TcpStream) {
        let _ = st.set_read_timeout(Some(Duration::from_millis(5)));
        let _ = st.set_nodelay(true);
        self.h245 = Some((st, Frames { buf: Vec::new() }));
        self.h245_listener = None;
        let mut first = self.neg.hello();
        first.append(&mut self.waiting);
        self.h245_send(first);
    }

    fn h245_connect(&mut self, to: SocketAddr) {
        match TcpStream::connect_timeout(&to, Duration::from_secs(4)) {
            Ok(st) => self.h245_opened(st),
            Err(e) => self.hub.log.warn(format!("H.323: no H.245 connection to {to}: {e}")),
        }
    }

    /// H.245 in their own connection: this side listens, and says where.
    fn h245_listen(&mut self, local: IpAddr, public: IpAddr) -> Option<SocketAddr> {
        let l = TcpListener::bind(SocketAddr::new(local, 0)).ok()?;
        let _ = l.set_nonblocking(true);
        let port = l.local_addr().ok()?.port();
        self.h245_listener = Some(l);
        Some(SocketAddr::new(public, port))
    }

    fn take_h245(&mut self, list: Vec<Value>) {
        let mut replies = Vec::new();
        for m in &list {
            replies.extend(self.neg.on(m));
        }
        self.h245_send(replies);
    }

    /// The phone line, with the media agreed on.
    fn start_line(&mut self, join: Joining, keys: Receiver<char>, hangup: Sender<()>, events: Receiver<CallEvent>, ended: Arc<AtomicBool>) -> bool {
        let a = self.neg.agreed.clone();
        let Some((remote, codec)) = a.audio_out else { return false };
        let Some(rtp) = self.rtp.take() else { return false };
        let video = self.vsock.take().and_then(|sock| {
            let (to, rtcp_out, pt_out) = a.video_out?;
            let (pt_in, rtcp_in) = a.video_in.unwrap_or((pt_out, None));
            let offer = crate::sipvideo::VideoOffer { port: to.port(), ip: Some(to.ip()), pt: Some(pt_in), first: 96, rtcp_mux: true };
            let mut line = VideoLine::new(sock, &offer, to.ip())?;
            line.rtcp = rtcp_in.or(rtcp_out).unwrap_or(to);
            line.pt_out = Some(pt_out);
            Some(line)
        });
        let pt_in = a.audio_in.map(Codec::pt);
        let hub = self.hub.clone();
        std::thread::spawn(move || {
            let line = Line { hub, rtp, remote, pt: codec.pt(), pt_in, dtmf: 101, events, dialog: Hangup::Signal(hangup), acked: Arc::new(AtomicBool::new(true)), dial_key: join.dial_key, video, keys: Some(keys) };
            line.run(join.code, join.pass, join.name, join.address);
            ended.store(true, Ordering::Relaxed);
        });
        true
    }

    /// Signalling until one side hangs up.
    fn run(mut self, join: Joining) {
        let (keys_tx, keys_rx) = channel::<char>();
        let (etx, erx) = channel();
        let (hangup_tx, hangup_rx) = channel::<()>();
        let ended = Arc::new(AtomicBool::new(false));
        let mut line_parts = Some((join, keys_rx, hangup_tx, erx));
        let started = Instant::now();
        let mut ready_at: Option<Instant> = None;
        let end = json!({ "command": { "endSessionCommand": { "disconnect": null } } });
        loop {
            // The line, once the sound both ways is known (or a little after the sound out is).
            if line_parts.is_some() {
                if self.neg.agreed.audio_out.is_some() {
                    let at = *ready_at.get_or_insert_with(Instant::now);
                    if self.neg.complete() || at.elapsed() >= Duration::from_secs(3) {
                        let (join, k, h, e) = line_parts.take().unwrap();
                        self.start_line(join, k, h, e, ended.clone());
                    }
                } else if started.elapsed() >= Duration::from_secs(20) {
                    self.hub.log.warn("H.323 call: no media channels; hung up".to_string());
                    self.h245_send(vec![end.clone()]);
                    self.release("undefinedReason", 0x2f);
                    break;
                }
            }
            if hangup_rx.try_recv().is_ok() {
                self.h245_send(vec![end.clone()]);
                self.release("undefinedReason", 0x10);
                break;
            }
            if ended.load(Ordering::Relaxed) {
                self.release("undefinedReason", 0x10);
                break;
            }
            if let Some(l) = &self.h245_listener {
                if let Ok((st, _)) = l.accept() {
                    let _ = st.set_nonblocking(false);
                    self.h245_opened(st);
                }
            }
            // H.245 in its own connection.
            let mut separate = Vec::new();
            let mut h245_gone = false;
            if let Some((st, fr)) = self.h245.as_mut() {
                loop {
                    match fr.next(st) {
                        Ok(Some(f)) => separate.extend(schema().decode(MSC, &f).ok()),
                        Ok(None) => break,
                        Err(()) => {
                            h245_gone = true;
                            break;
                        }
                    }
                }
            }
            if h245_gone {
                self.h245 = None;
            }
            self.take_h245(separate);
            // The call signalling.
            let mut released = false;
            match self.frames.next(&mut self.s) {
                Ok(Some(f)) => {
                    if let Ok(q) = parse_q931(&f) {
                        self.take_h245(q.h245());
                        released = q.kind == kind::RELEASE_COMPLETE;
                        if q.kind == kind::STATUS_ENQUIRY {
                            // Call state 10: active.
                            let v = json!({ "protocolIdentifier": H225_PROTOCOL, "callIdentifier": { "guid": self.call_id } });
                            let _ = self.q931(kind::STATUS, &[(IE_CAUSE, vec![0x80, 0x9e]), (IE_CALL_STATE, vec![0x0a])], "status", v, &[]);
                        }
                        if let Some(("facility", b)) = q.body() {
                            // The other side asks for H.245 in its own connection.
                            if body_reason(b) == "startH245" && self.h245.is_none() {
                                if let Some(a) = b.get("h245Address").and_then(from_h225_address) {
                                    self.h245_connect(a);
                                }
                            }
                        }
                    }
                }
                Ok(None) => {}
                Err(()) => released = true,
            }
            let keys: Vec<char> = self.neg.keys.drain(..).collect();
            for k in keys {
                let _ = keys_tx.send(k);
            }
            let due = self.neg.tick();
            self.h245_send(due);
            if released || self.neg.end || h245_gone {
                let _ = etx.send(CallEvent::Bye);
                if !released {
                    self.release("undefinedReason", 0x10);
                }
                break;
            }
        }
        crate::h323ras::disengage(&self.hub, self.called, self.crv, &self.conference, &self.call_id);
    }
}

/// A call from a room system.
fn call(hub: &Arc<Hub>, mut s: TcpStream) -> Result<(), String> {
    let peer = s.peer_addr().map_err(|e| e.to_string())?;
    let local_ip = s.local_addr().map_err(|e| e.to_string())?.ip();
    let public = public_ip(hub, local_ip);
    let _ = s.set_read_timeout(Some(Duration::from_millis(20)));
    let _ = s.set_nodelay(true);
    let mut frames = Frames { buf: Vec::new() };
    let started = Instant::now();
    let setup = loop {
        match frames.next(&mut s) {
            Ok(Some(f)) => {
                let q = parse_q931(&f)?;
                if q.kind == kind::SETUP {
                    break q;
                }
            }
            Ok(None) if started.elapsed() < Duration::from_secs(10) => {}
            _ => return Err("no Setup".into()),
        }
    };
    let (_, body) = setup.body().filter(|(k, _)| *k == "setup").ok_or("not a Setup")?;
    let body = body.clone();
    let tunnel = setup.uu.as_ref().and_then(|u| u.pointer("/h323-uu-pdu/h245Tunnelling")).and_then(|x| x.as_bool()) == Some(true);
    let call_id = body.pointer("/callIdentifier/guid").cloned().unwrap_or_else(|| Value::from("00".repeat(16)));
    let conference = body["conferenceID"].clone();
    let (rtp, vsock) = media_sockets(hub, local_ip)?;
    let audio_here = SocketAddr::new(public, port_of(&rtp));
    let video_here = vsock.as_ref().map(|v| SocketAddr::new(public, port_of(v)));
    let fast: Vec<Value> = body["fastStart"].as_array().cloned().unwrap_or_default();
    let chosen = choose(&proposals(&fast));
    let mut sess = Session {
        hub: hub.clone(),
        s,
        frames,
        crv: setup.crv,
        called: true,
        call_id: call_id.clone(),
        conference: conference.clone(),
        tunnel,
        h245: None,
        h245_listener: None,
        waiting: Vec::new(),
        neg: Negotiation::new(audio_here, video_here, chosen.is_some()),
        rtp: Some(rtp),
        vsock,
    };
    // Admission by the gatekeeper, when the server is registered.
    let dest: Vec<Value> = body["destinationAddress"].as_array().cloned().unwrap_or_default();
    if let Err(e) = crate::h323ras::admission(hub, true, setup.crv, &conference, &call_id, &dest, None, Some(peer)) {
        hub.log.warn(format!("H.323 call from {peer}: the gatekeeper did not admit it ({e})"));
        sess.release("noPermission", 0x15);
        return Ok(());
    }
    let base = || json!({ "protocolIdentifier": H225_PROTOCOL, "destinationInfo": endpoint(), "callIdentifier": { "guid": call_id }, "multipleCalls": false, "maintainConnection": false });
    sess.q931(kind::CALL_PROCEEDING, &[], "callProceeding", base(), &[])?;
    let mut connect = base();
    connect["conferenceID"] = conference;
    // Fast Connect: the answers to the channels taken.
    if let Some(c) = &chosen {
        let mut answers = vec![hex(&answer(&c.audio_in, audio_here, 0)?), hex(&answer(&c.audio_out, audio_here, 101)?)];
        let mut agreed = Agreed::from_chosen(c);
        match (&c.video_in, &c.video_out, video_here) {
            (Some(vin), Some(vout), Some(vh)) if agreed.video_out.is_some() => {
                answers.push(hex(&answer(vin, vh, 0)?));
                answers.push(hex(&answer(vout, vh, 102)?));
            }
            _ => {
                agreed.video_out = None;
                agreed.video_in = None;
            }
        }
        sess.neg.agreed = agreed;
        connect["fastStart"] = Value::from(answers);
    } else if !fast.is_empty() {
        connect["fastConnectRefused"] = Value::Null;
    }
    // H.245: tunnelled, to the caller's address, or to this side's.
    let mut first = Vec::new();
    for m in setup.h245() {
        first.extend(sess.neg.on(&m));
    }
    if tunnel {
        first.extend(sess.neg.hello());
    } else {
        sess.waiting = std::mem::take(&mut first);
        match body.get("h245Address").and_then(from_h225_address) {
            Some(a) => sess.h245_connect(a),
            None => {
                if let Some(a) = sess.h245_listen(local_ip, public) {
                    connect["h245Address"] = h225_address(a);
                }
            }
        }
    }
    let (code, pass, name) = plan_and_name(&body, &setup);
    sess.q931(kind::CONNECT, &[], "connect", connect, &first)?;
    hub.log.info(format!("H.323 call from {peer} ({name}){}", if chosen.is_some() { "" } else { ", channels by H.245" }));
    sess.run(Joining { code, pass, name, address: peer.ip().to_string(), dial_key: String::new() });
    Ok(())
}

/// A call a host asked for: placed, then a line like any other.
pub fn dial(hub: &Arc<Hub>, d: Dial) {
    if let Err((state, why)) = place(hub, &d) {
        hub.dial_state(d.by, &d.number, state, &why, &d.key);
    }
}

fn place(hub: &Arc<Hub>, d: &Dial) -> Result<(), (&'static str, String)> {
    let fail = |why: &str| ("failed", why.to_string());
    let (alias, host) = dial_target(&d.number).ok_or_else(|| fail("badNumber"))?;
    let dest: Vec<Value> = alias.as_deref().map(|a| crate::h323ras::aliases(a, "")).unwrap_or_default();
    let mut to = match &host {
        Some(h) => Some(resolve(h, 1720).ok_or_else(|| fail("unknownHost"))?),
        None => None,
    };
    let crv: u16 = rand::random::<u16>() % 0x7ffe + 1;
    let conference = Value::from(hex(&rand::random::<[u8; 16]>()));
    let call_id = Value::from(hex(&rand::random::<[u8; 16]>()));
    // The gatekeeper admits the call, and finds where an alias is.
    match crate::h323ras::admission(hub, false, crv, &conference, &call_id, &dest, to, None) {
        Ok(Some(a)) => to = Some(a),
        Ok(None) => {}
        Err(e) => return Err(("failed", e)),
    }
    let to = to.ok_or_else(|| fail("noGatekeeper"))?;
    let placed = place_admitted(hub, d, to, alias, dest, crv, conference.clone(), call_id.clone());
    if placed.is_err() {
        // Admitted, and not answered: the gatekeeper hears it is over.
        crate::h323ras::disengage(hub, false, crv, &conference, &call_id);
    }
    placed
}

#[allow(clippy::too_many_arguments)]
fn place_admitted(hub: &Arc<Hub>, d: &Dial, to: SocketAddr, alias: Option<String>, dest: Vec<Value>, crv: u16, conference: Value, call_id: Value) -> Result<(), (&'static str, String)> {
    let fail = |why: &str| ("failed", why.to_string());
    let cfg = hub.cfg();
    let mut s = TcpStream::connect_timeout(&to, Duration::from_secs(5)).map_err(|_| fail("unreachable"))?;
    let local_ip = s.local_addr().map_err(|e| fail(&e.to_string()))?.ip();
    let public = public_ip(hub, local_ip);
    let _ = s.set_read_timeout(Some(Duration::from_millis(20)));
    let _ = s.set_nodelay(true);
    let (rtp, vsock) = media_sockets(hub, local_ip).map_err(|e| fail(&e))?;
    let audio_here = SocketAddr::new(public, port_of(&rtp));
    let video_here = vsock.as_ref().map(|v| SocketAddr::new(public, port_of(v)));
    let neg = Negotiation::new(audio_here, video_here, false);
    let fast = offer(audio_here, audio_here, video_here.map(|v| (v, v, 96))).map_err(|e| fail(&e))?;
    let mut setup = json!({
        "protocolIdentifier": H225_PROTOCOL,
        "sourceAddress": crate::h323ras::aliases(&cfg.h323_alias, &cfg.name),
        "sourceInfo": endpoint(),
        "destCallSignalAddress": h225_address(to),
        "activeMC": false,
        "conferenceID": conference,
        "conferenceGoal": { "create": null },
        "callType": { "pointToPoint": null },
        "sourceCallSignalAddress": h225_address(SocketAddr::new(public, hub.h323_port.load(Ordering::Relaxed))),
        "callIdentifier": { "guid": call_id },
        "fastStart": fast,
        "mediaWaitForConnect": false, "canOverlapSend": false, "multipleCalls": false, "maintainConnection": false,
    });
    if !dest.is_empty() {
        setup["destinationAddress"] = Value::from(dest.clone());
    }
    let mut ies = vec![(0x04, vec![0x88, 0x90, 0xa5]), (IE_DISPLAY, cfg.name.chars().take(80).collect::<String>().into_bytes())];
    if let Some(a) = alias.as_deref().filter(|a| a.chars().all(|c| c.is_ascii_digit() || c == '*' || c == '#')) {
        let mut v = vec![0x81];
        v.extend_from_slice(a.as_bytes());
        ies.push((IE_CALLED, v));
    }
    let msg = build_q931(crv, false, kind::SETUP, &ies, Some(&uu("setup", setup, &neg.hello()).map_err(|e| fail(&e))?)).map_err(|e| fail(&e))?;
    s.write_all(&msg).map_err(|_| fail("unreachable"))?;
    let mut sess = Session { hub: hub.clone(), s, frames: Frames { buf: Vec::new() }, crv, called: false, call_id, conference, tunnel: true, h245: None, h245_listener: None, waiting: Vec::new(), neg, rtp: Some(rtp), vsock };
    // Until it is answered (or not).
    let started = Instant::now();
    let mut ringing = false;
    let mut answers: Option<Vec<Value>> = None;
    let connect = loop {
        if started.elapsed() > Duration::from_secs(45) {
            sess.release("undefinedReason", 0x13);
            return Err(("noAnswer", String::new()));
        }
        let q = match sess.frames.next(&mut sess.s) {
            Ok(Some(f)) => match parse_q931(&f) {
                Ok(q) => q,
                Err(_) => continue,
            },
            Ok(None) => continue,
            Err(()) => return Err(fail("closed")),
        };
        if let Some(t) = q.uu.as_ref().and_then(|u| u.pointer("/h323-uu-pdu/h245Tunnelling")).and_then(|x| x.as_bool()) {
            sess.tunnel = t;
        }
        let tunnelled = q.h245();
        if sess.tunnel {
            sess.take_h245(tunnelled);
        }
        if let Some((_, b)) = q.body() {
            if answers.is_none() {
                answers = b["fastStart"].as_array().cloned();
            }
        }
        match q.kind {
            kind::ALERTING if !ringing => {
                ringing = true;
                hub.dial_state(d.by, &d.number, "ringing", "", &d.key);
            }
            kind::CONNECT => break q,
            kind::RELEASE_COMPLETE => return Err(release_state(&q)),
            kind::FACILITY => {
                if let Some(("facility", b)) = q.body() {
                    if matches!(body_reason(b).as_str(), "callForwarded" | "routeCallToGatekeeper" | "routeCallToMC") {
                        sess.release("undefinedReason", 0x10);
                        return Err(fail("forwarded"));
                    }
                }
            }
            _ => {}
        }
    };
    // Fast Connect answered, or the channels open by H.245.
    let agreed = Agreed::from_answers(&proposals(&answers.unwrap_or_default()));
    if agreed.audio_out.is_some() && agreed.audio_in.is_some() {
        if video_here.is_none() || agreed.video_out.is_none() {
            sess.neg.agreed = Agreed { video_out: None, video_in: None, ..agreed };
        } else {
            sess.neg.agreed = agreed;
        }
        sess.neg.fast = true;
    }
    if !sess.tunnel {
        if let Some(a) = connect.body().and_then(|(_, b)| b.get("h245Address")).and_then(from_h225_address) {
            sess.h245_connect(a);
        }
    }
    hub.dial_state(d.by, &d.number, "answered", "", &d.key);
    let name = if d.name.is_empty() { d.number.clone() } else { d.name.clone() };
    sess.run(Joining { code: Some(d.code.clone()), pass: None, name, address: to.ip().to_string(), dial_key: d.key.clone() });
    Ok(())
}

/// A room system's messages, as the tests send them.
pub mod sample {
    use super::*;

    /// A room system's fastStart: G.711 µ-law and A-law both ways, H.264 both ways (payload type 109).
    pub fn offer(media_ip: [u8; 4], audio_port: u16, video_port: u16) -> Vec<Value> {
        let addr = |port: u16| SocketAddr::from((media_ip, port));
        super::offer(addr(audio_port), addr(audio_port + 1), Some((addr(video_port), addr(video_port + 1), 109))).unwrap()
    }

    pub fn setup(alias: &str, fast: Vec<Value>, h245: &[Value]) -> Vec<u8> {
        setup_with(alias, fast, h245, true, None)
    }

    /// A Setup with H.245 tunnelled or not, and the caller's own H.245 address.
    pub fn setup_with(alias: &str, fast: Vec<Value>, h245: &[Value], tunnelling: bool, h245_address: Option<SocketAddr>) -> Vec<u8> {
        let mut body = json!({
            "protocolIdentifier": H225_PROTOCOL,
            "sourceAddress": [{ "h323-ID": "Board room" }],
            "sourceInfo": { "terminal": {}, "mc": false, "undefinedNode": false },
            "destinationAddress": [{ "dialledDigits": alias }],
            "activeMC": false,
            "conferenceID": "0102030405060708090a0b0c0d0e0f10",
            "conferenceGoal": { "create": null },
            "callType": { "pointToPoint": null },
            "callIdentifier": { "guid": "a1a2a3a4a5a6a7a8a9aaabacadaeafb0" },
            "mediaWaitForConnect": false, "canOverlapSend": false, "multipleCalls": false, "maintainConnection": false,
        });
        if !fast.is_empty() {
            body["fastStart"] = Value::from(fast);
        }
        if let Some(a) = h245_address {
            body["h245Address"] = h225_address(a);
        }
        build_q931(0x1234, false, kind::SETUP, &[(0x04, vec![0x88, 0x90, 0xa5]), (IE_DISPLAY, b"Board room".to_vec())], Some(&uu_with("setup", body, h245, tunnelling).unwrap())).unwrap()
    }

    /// A room system's capabilities: G.711 µ-law and H.264.
    pub fn capabilities(seq: i64) -> Value {
        super::capabilities(seq)
    }

    /// The channel a room system opens to send: G.711 µ-law (or H.264, payload type 109).
    pub fn open(n: i64, video: bool, control: SocketAddr) -> Value {
        let (data, session) = if video { (Codec::H264.data_type(), 2) } else { (Codec::Pcmu.data_type(), 1) };
        let mut h = json!({ "sessionID": session, "mediaControlChannel": h245_address(control) });
        if video {
            h["dynamicRTPPayloadType"] = Value::from(109);
        }
        json!({ "request": { "openLogicalChannel": { "forwardLogicalChannelNumber": n, "forwardLogicalChannelParameters": { "dataType": data, "multiplexParameters": { "h2250LogicalChannelParameters": h } } } } })
    }

    /// The room system's acknowledgement of a channel the server opened: where it receives.
    pub fn open_ack(n: i64, media: SocketAddr) -> Value {
        json!({ "response": { "openLogicalChannelAck": { "forwardLogicalChannelNumber": n, "forwardMultiplexAckParameters": { "h2250LogicalChannelAckParameters": { "sessionID": 1, "mediaChannel": h245_address(media), "mediaControlChannel": h245_address(SocketAddr::new(media.ip(), media.port() + 1)) } } } } })
    }
}

#[cfg(test)]
mod tests {
    use super::sample::{offer, setup};
    use super::*;

    #[test]
    fn a_setup_and_its_fast_connect_answer() {
        let msg = setup("1234567890*42", offer([10, 0, 0, 7], 5000, 5010), &[]);
        assert_eq!(&msg[..2], &[3, 0]);
        let q = parse_q931(&msg[4..]).unwrap();
        assert_eq!((q.crv, q.from_called, q.kind), (0x1234, false, kind::SETUP));
        let (name, body) = q.body().unwrap();
        assert_eq!(name, "setup");
        assert_eq!(plan_and_name(body, &q), (Some("123-4567-890".into()), Some("42".into()), "Board room".into()));
        let list = proposals(body["fastStart"].as_array().unwrap());
        assert_eq!(list.len(), 6);
        let c = choose(&list).unwrap();
        assert_eq!((c.audio_in.codec, c.audio_out.codec), (Codec::Pcmu, Codec::Pcmu), "the caller's first choice");
        assert_eq!(c.audio_out.media, Some("10.0.0.7:5000".parse().unwrap()));
        assert_eq!(c.audio_in.control, Some("10.0.0.7:5001".parse().unwrap()));
        let (vin, vout) = (c.video_in.clone().unwrap(), c.video_out.clone().unwrap());
        assert_eq!((vin.payload_type, vout.media), (Some(109), Some("10.0.0.7:5010".parse().unwrap())));
        // The answers: where this side receives, and its own channel number for what it sends.
        let here: SocketAddr = "10.0.0.1:7000".parse().unwrap();
        let a_in = schema().decode(OLC, &answer(&c.audio_in, here, 0).unwrap()).unwrap();
        assert_eq!(from_h245_address(&a_in["forwardLogicalChannelParameters"]["multiplexParameters"]["h2250LogicalChannelParameters"]["mediaChannel"]), Some(here));
        let a_out = schema().decode(OLC, &answer(&c.audio_out, here, 101).unwrap()).unwrap();
        assert_eq!(a_out["forwardLogicalChannelNumber"], 101);
        let rev = &a_out["reverseLogicalChannelParameters"]["multiplexParameters"]["h2250LogicalChannelParameters"];
        assert_eq!((from_h245_address(&rev["mediaChannel"]), from_h245_address(&rev["mediaControlChannel"])), (Some("10.0.0.7:5000".parse().unwrap()), Some(here)));
        // Dialled as an H.323 URL, or only the server: the keypad asks.
        let q2 = parse_q931(&setup("1234567890", vec![], &[])[4..]).unwrap();
        assert_eq!(plan_and_name(q2.body().unwrap().1, &q2).0, Some("123-4567-890".into()));
        assert!(choose(&proposals(&[])).is_none(), "no Fast Connect: the channels open by H.245");
        // The called side's answers, as the server reads them on a call it placed.
        let answered: Vec<Value> = vec![hex(&answer(&c.audio_in, here, 0).unwrap()).into(), hex(&answer(&c.audio_out, here, 101).unwrap()).into(), hex(&answer(&vin, here, 0).unwrap()).into(), hex(&answer(&vout, here, 102).unwrap()).into()];
        let a = Agreed::from_answers(&proposals(&answered));
        assert_eq!(a.audio_out, Some((here, Codec::Pcmu)), "the caller sends where the called side receives");
        assert_eq!(a.audio_in, Some(Codec::Pcmu));
        assert_eq!(a.video_out, Some((here, Some(here), 109)));
        assert_eq!(Agreed::from_chosen(&c).audio_out, Some(("10.0.0.7:5000".parse().unwrap(), Codec::Pcmu)));
    }

    #[test]
    fn addresses_and_dial_targets() {
        let a: SocketAddr = "10.1.2.3:1720".parse().unwrap();
        assert_eq!(h225_address(a), json!({ "ipAddress": { "ip": "0a010203", "port": 1720 } }));
        assert_eq!(from_h225_address(&h225_address(a)), Some(a));
        let v6: SocketAddr = "[::1]:1720".parse().unwrap();
        assert_eq!(from_h225_address(&h225_address(v6)), Some(v6));
        assert_eq!(resolve("127.0.0.1", 1720), Some("127.0.0.1:1720".parse().unwrap()));
        assert_eq!(resolve("127.0.0.1:2000", 1720), Some("127.0.0.1:2000".parse().unwrap()));
        assert_eq!(resolve("[::1]", 1719), Some("[::1]:1719".parse().unwrap()));
        let t = |n: &str| dial_target(n);
        assert_eq!(t("h323:room@10.0.0.5"), Some((Some("room".into()), Some("10.0.0.5".into()))));
        assert_eq!(t("H323:10.0.0.5:1721"), Some((None, Some("10.0.0.5:1721".into()))));
        assert_eq!(t("h323:4000"), Some((Some("4000".into()), None)), "an alias: through the gatekeeper");
        assert_eq!(t("h323:board.example.com"), Some((None, Some("board.example.com".into()))));
        assert_eq!(t("h323:"), None);
        assert_eq!(t("h323:a@b@"), None);
        assert_eq!(t("sip:x@y"), None);
        let rc = |cause: u8, reason: &str| {
            let m = build_q931(1, true, kind::RELEASE_COMPLETE, &[(IE_CAUSE, vec![0x80, 0x80 | cause])], Some(&uu("releaseComplete", json!({ "protocolIdentifier": H225_PROTOCOL, "reason": { reason: null } }), &[]).unwrap())).unwrap();
            release_state(&parse_q931(&m[4..]).unwrap()).0
        };
        assert_eq!(rc(17, "undefinedReason"), "busy");
        assert_eq!(rc(16, "inConf"), "busy");
        assert_eq!(rc(21, "undefinedReason"), "declined");
        assert_eq!(rc(19, "undefinedReason"), "noAnswer");
        assert_eq!(rc(16, "unreachableDestination"), "failed");
    }

    /// Without Fast Connect: capabilities, master/slave determination, then each side opens the
    /// channels it sends on.
    #[test]
    fn channels_opened_by_h245() {
        let here: SocketAddr = "10.0.0.1:7000".parse().unwrap();
        let vhere: SocketAddr = "10.0.0.1:7002".parse().unwrap();
        let mut n = Negotiation::new(here, Some(vhere), false);
        let hello = n.hello();
        assert!(hello[0].pointer("/request/terminalCapabilitySet").is_some());
        assert_eq!(hello[1].pointer("/request/masterSlaveDetermination/terminalType"), Some(&json!(TERMINAL_TYPE)));
        assert!(n.tick().is_empty(), "nothing opens before the other side's capabilities");
        let r = n.on(&capabilities(3));
        assert_eq!(r, vec![json!({ "response": { "terminalCapabilitySetAck": { "sequenceNumber": 3 } } })]);
        // Their determination: they are master; this side's ends with their acknowledgement.
        let r = n.on(&json!({ "request": { "masterSlaveDetermination": { "terminalType": 50, "statusDeterminationNumber": 99 } } }));
        assert_eq!(r[0].pointer("/response/masterSlaveDeterminationAck/decision"), Some(&json!({ "master": null })));
        assert!(n.on(&json!({ "response": { "masterSlaveDeterminationAck": { "decision": { "slave": null } } } })).is_empty(), "acknowledged already");
        let open = n.tick();
        assert_eq!(open.len(), 2, "sound and video: {open:?}");
        assert_eq!(open[0].pointer("/request/openLogicalChannel/forwardLogicalChannelNumber"), Some(&json!(101)));
        assert!(open[0].pointer("/request/openLogicalChannel/forwardLogicalChannelParameters/dataType/audioData/g711Ulaw64k").is_some());
        assert!(open[1].pointer("/request/openLogicalChannel/forwardLogicalChannelParameters/dataType/videoData/genericVideoCapability").is_some());
        assert!(n.tick().is_empty(), "once");
        for m in &open {
            assert_eq!(&schema().decode(MSC, &schema().encode(MSC, m).unwrap()).unwrap(), m);
        }
        // Their channels: acknowledged with where this side receives.
        let them: SocketAddr = "10.0.0.7:5001".parse().unwrap();
        let r = n.on(&sample::open(1, false, them));
        let ack = r[0].pointer("/response/openLogicalChannelAck").unwrap();
        assert_eq!(from_h245_address(&ack["forwardMultiplexAckParameters"]["h2250LogicalChannelAckParameters"]["mediaChannel"]), Some(here));
        assert_eq!(&schema().decode(MSC, &schema().encode(MSC, &r[0]).unwrap()).unwrap(), &r[0]);
        let r = n.on(&sample::open(2, true, "10.0.0.7:5011".parse().unwrap()));
        assert_eq!(from_h245_address(&r[0]["response"]["openLogicalChannelAck"]["forwardMultiplexAckParameters"]["h2250LogicalChannelAckParameters"]["mediaChannel"]), Some(vhere));
        assert!(!n.complete());
        // Their acknowledgements: where this side sends.
        n.on(&sample::open_ack(101, "10.0.0.7:5000".parse().unwrap()));
        assert!(!n.complete(), "the video is still to come");
        n.on(&sample::open_ack(102, "10.0.0.7:5010".parse().unwrap()));
        assert!(n.complete());
        assert_eq!(n.agreed, Agreed { audio_out: Some(("10.0.0.7:5000".parse().unwrap(), Codec::Pcmu)), audio_in: Some(Codec::Pcmu), video_out: Some(("10.0.0.7:5010".parse().unwrap(), Some("10.0.0.7:5011".parse().unwrap()), 96)), video_in: Some((109, Some("10.0.0.7:5011".parse().unwrap()))) });
        // Sound refused in µ-law: A-law; their own determination when this side started it.
        let mut m = Negotiation::new(here, None, false);
        m.on(&capabilities(1));
        m.on(&json!({ "response": { "masterSlaveDeterminationAck": { "decision": { "slave": null } } } }))
            .first()
            .map(|a| assert_eq!(a.pointer("/response/masterSlaveDeterminationAck/decision"), Some(&json!({ "master": null })), "this side is slave: the other master"))
            .expect("this side's acknowledgement");
        let open = m.tick();
        assert_eq!(open.len(), 1, "no video socket: sound only");
        let r = m.on(&json!({ "response": { "openLogicalChannelReject": { "forwardLogicalChannelNumber": 101, "cause": { "dataTypeNotSupported": null } } } }));
        assert!(r[0].pointer("/request/openLogicalChannel/forwardLogicalChannelParameters/dataType/audioData/g711Alaw64k").is_some());
        // After Fast Connect, channels are refused.
        let mut f = Negotiation::new(here, None, true);
        assert!(f.on(&sample::open(1, false, them))[0].pointer("/response/openLogicalChannelReject").is_some());
        f.on(&capabilities(1));
        assert!(f.tick().is_empty());
    }

    /// Wireshark (when installed) reads every message this side sends, and those the tests send.
    #[test]
    fn wireshark_reads_the_messages() {
        let find = |name: &str| -> Option<std::path::PathBuf> {
            let exe = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
            let mut dirs: Vec<std::path::PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
            dirs.push("C:/Program Files/Wireshark".into());
            dirs.push("/Applications/Wireshark.app/Contents/MacOS".into());
            dirs.into_iter().map(|d| d.join(&exe)).find(|p| p.is_file())
        };
        let (Some(text2pcap), Some(tshark)) = (find("text2pcap"), find("tshark")) else {
            eprintln!("skipped: Wireshark is not installed");
            return;
        };
        let guid = "a1a2a3a4a5a6a7a8a9aaabacadaeafb0";
        let base = || json!({ "protocolIdentifier": H225_PROTOCOL, "destinationInfo": endpoint(), "callIdentifier": { "guid": guid }, "multipleCalls": false, "maintainConnection": false });
        let c = choose(&proposals(&offer([10, 0, 0, 7], 5000, 5010))).unwrap();
        let here: SocketAddr = "10.0.0.1:7000".parse().unwrap();
        let mut connect = base();
        connect["conferenceID"] = Value::from("0102030405060708090a0b0c0d0e0f10");
        connect["fastStart"] = json!([hex(&answer(&c.audio_in, here, 0).unwrap()), hex(&answer(&c.audio_out, here, 101).unwrap()), hex(&answer(c.video_in.as_ref().unwrap(), here, 0).unwrap()), hex(&answer(c.video_out.as_ref().unwrap(), here, 102).unwrap())]);
        let msd = json!({ "request": { "masterSlaveDetermination": { "terminalType": 50, "statusDeterminationNumber": 99 } } });
        let mut neg = Negotiation::new(here, Some("10.0.0.1:7002".parse().unwrap()), false);
        let mut first = neg.on(&msd);
        first.extend(neg.hello());
        // Without Fast Connect: the channels this side opens and its acknowledgement of theirs.
        neg.on(&capabilities(1));
        let mut slow = neg.tick();
        slow.extend(neg.on(&sample::open(1, false, "10.0.0.7:5001".parse().unwrap())));
        slow.push(json!({ "response": { "closeLogicalChannelAck": { "forwardLogicalChannelNumber": 1 } } }));
        let mut slow_connect = base();
        slow_connect["conferenceID"] = Value::from("0102030405060708090a0b0c0d0e0f10");
        slow_connect["h245Address"] = h225_address("10.0.0.1:7100".parse().unwrap());
        slow_connect["fastConnectRefused"] = Value::Null;
        let sent: Vec<(bool, Vec<u8>)> = vec![
            (false, setup("1234567890*42", offer([10, 0, 0, 7], 5000, 5010), &[capabilities(1), msd.clone()])),
            (true, build_q931(0x1234, true, kind::CALL_PROCEEDING, &[], Some(&uu("callProceeding", base(), &[]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::CONNECT, &[], Some(&uu("connect", connect, &first).unwrap())).unwrap()),
            (false, build_q931(0x1234, false, kind::FACILITY, &[], Some(&uu("empty", Value::Null, &[json!({ "indication": { "userInput": { "signal": { "signalType": "5", "duration": 100 } } } })]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::STATUS, &[(IE_CAUSE, vec![0x80, 0x9e]), (IE_CALL_STATE, vec![0x0a])], Some(&uu("status", json!({ "protocolIdentifier": H225_PROTOCOL, "callIdentifier": { "guid": guid } }), &[]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::FACILITY, &[], Some(&uu("empty", Value::Null, &[json!({ "command": { "endSessionCommand": { "disconnect": null } } })]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::RELEASE_COMPLETE, &[(IE_CAUSE, vec![0x80, 0x90])], Some(&uu("releaseComplete", json!({ "protocolIdentifier": H225_PROTOCOL, "reason": { "undefinedReason": null }, "callIdentifier": { "guid": guid } }), &[]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::CONNECT, &[], Some(&uu_with("connect", slow_connect, &[], false).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::FACILITY, &[], Some(&uu("empty", Value::Null, &slow).unwrap())).unwrap()),
        ];
        let dir = std::env::temp_dir().join(format!("mymeet-h323-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // One packet each, the room system's to port 1720 ("I") and the answers back ("O").
        let dump = |packets: &[(bool, Vec<u8>)]| {
            let mut out = String::new();
            for (from_server, bytes) in packets {
                out.push_str(if *from_server { "O\n" } else { "I\n" });
                for (i, chunk) in bytes.chunks(16).enumerate() {
                    out.push_str(&format!("{:06x} {}\n", i * 16, chunk.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ")));
                }
            }
            out
        };
        // RAS to the gatekeeper (UDP 1719).
        let ras: Vec<(bool, Vec<u8>)> = crate::h323ras::sample_messages().into_iter().map(|m| (true, crate::h323ras::encode(&m).unwrap())).collect();
        let read = |name: &str, text: String, args: &[&str]| -> String {
            std::fs::write(dir.join(format!("{name}.txt")), text).unwrap();
            let ok = std::process::Command::new(&text2pcap).arg("-q").args(args).arg(dir.join(format!("{name}.txt"))).arg(dir.join(format!("{name}.pcap"))).status().unwrap();
            assert!(ok.success());
            let out = std::process::Command::new(&tshark).args(["-n", "-V", "-r"]).arg(dir.join(format!("{name}.pcap"))).output().unwrap();
            String::from_utf8_lossy(&out.stdout).to_string()
        };
        let text = read("call", dump(&sent), &["-D", "-T", "1720,50000"]);
        let ras_text = read("ras", dump(&ras), &["-D", "-u", "50001,1719"]);
        let _ = std::fs::remove_dir_all(&dir);
        if std::env::var_os("H323_DUMP").is_some() {
            std::fs::write(std::env::temp_dir().join("h323-tshark.txt"), format!("{text}\n{ras_text}")).unwrap();
        }
        for t in [&text, &ras_text] {
            assert!(!t.contains("Malformed") && !t.contains("[Expert Info (Error"), "{t}");
        }
        for want in ["h323-message-body: setup", "h323-message-body: callProceeding", "h323-message-body: connect", "h323-message-body: releaseComplete", "terminalCapabilitySet", "masterSlaveDeterminationAck", "masterSlaveDetermination", "endSessionCommand", "signalType: 5", "g711Ulaw64k", "genericVideoCapability", "tsapIdentifier: 7000", "tsapIdentifier: 5000", "dialledDigits: 1234567890*42", "productId: MyNetMeetingServer", "openLogicalChannelAck", "openLogicalChannel", "closeLogicalChannelAck", "fastConnectRefused", "h245Tunnelling: False", "terminalType: 40"] {
            assert!(text.contains(want), "Wireshark does not show {want:?}:\n{text}");
        }
        for want in ["registrationRequest", "admissionRequest", "disengageRequest", "unregistrationRequest", "infoRequestResponse", "unregistrationConfirm", "terminalAlias", "h323-ID: meet", "dialledDigits: 4000", "answerCall: True"] {
            assert!(ras_text.contains(want), "Wireshark does not show {want:?}:\n{ras_text}");
        }
    }

    #[test]
    fn tunnelled_h245() {
        let tcs = capabilities(7);
        let b = schema().encode(MSC, &tcs).unwrap();
        assert_eq!(schema().decode(MSC, &b).unwrap(), tcs);
        let mut n = Negotiation::new("10.0.0.1:7000".parse().unwrap(), None, true);
        assert_eq!(n.on(&tcs), vec![json!({ "response": { "terminalCapabilitySetAck": { "sequenceNumber": 7 } } })]);
        let msd = json!({ "request": { "masterSlaveDetermination": { "terminalType": 50, "statusDeterminationNumber": 12345 } } });
        assert_eq!(n.on(&msd)[0].pointer("/response/masterSlaveDeterminationAck/decision"), Some(&json!({ "master": null })));
        let mut keys = |m: Value| {
            n.on(&schema().decode(MSC, &schema().encode(MSC, &m).unwrap()).unwrap());
            n.keys.drain(..).collect::<Vec<char>>()
        };
        assert_eq!(keys(json!({ "indication": { "userInput": { "alphanumeric": "12#" } } })), vec!['1', '2', '#']);
        assert_eq!(keys(json!({ "indication": { "userInput": { "signal": { "signalType": "*", "duration": 100 } } } })), vec!['*']);
        n.on(&json!({ "command": { "endSessionCommand": { "disconnect": null } } }));
        assert!(n.end);
        // A Q.931 message with tunnelled H.245 round-trips.
        let msg = build_q931(9, true, kind::FACILITY, &[], Some(&uu("empty", Value::Null, std::slice::from_ref(&msd)).unwrap())).unwrap();
        let q = parse_q931(&msg[4..]).unwrap();
        assert!(q.from_called);
        assert_eq!(q.h245(), vec![msd]);
    }
}
