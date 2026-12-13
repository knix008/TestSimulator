//! Joining from H.323 room systems: call signalling (H.225.0, Q.931 messages on TCP, port 1720 by
//! default) with Fast Connect, and H.245 tunnelled in the same connection.
//!
//! A room system calls `<meeting code>*<passcode>` (as dialled digits, an H.323 ID, a URL ID or the
//! called number), or the server's address alone and answers the tones with its keypad. Its Setup
//! carries the media channels it proposes (fastStart: H.245 OpenLogicalChannel structures, PER); the
//! server takes G.711 sound both ways and H.264 video both ways when offered, answers with its own
//! addresses in Connect, and the call goes on as a phone line does (sip.rs `Line`): the sound through
//! the meeting's phone bridge, the camera to everyone, the active speaker back.
//!
//! H.245 in the tunnel: the server acknowledges the capability set and the master/slave
//! determination (the room system is master), sends its own capabilities, answers round-trip delay
//! requests, takes keypad keys (userInput: alphanumeric or signal) and hangs up on endSession.
//! A call without Fast Connect is refused (ReleaseComplete, reason undefinedReason).
//!
//! The messages are PER (per.rs) with the H.225.0/H.245 type table (h323.json).

use crate::hub::Hub;
use crate::per::{hex, schema, unhex};
use crate::sip::{CallEvent, Hangup, Line, VideoLine};
use serde_json::{json, Value};
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::channel;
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
    let mut pdu = json!({ "h323-message-body": { body: value }, "h245Tunnelling": true });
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

// ───────── addresses in H.245

pub fn h245_address(a: SocketAddr) -> Value {
    match a.ip() {
        IpAddr::V4(ip) => json!({ "unicastAddress": { "iPAddress": { "network": hex(&ip.octets()), "tsapIdentifier": a.port() } } }),
        IpAddr::V6(ip) => json!({ "unicastAddress": { "iP6Address": { "network": hex(&ip.octets()), "tsapIdentifier": a.port() } } }),
    }
}

pub fn from_h245_address(v: &Value) -> Option<SocketAddr> {
    let u = v.get("unicastAddress")?;
    let (net, port) = if let Some(x) = u.get("iPAddress") { (x.get("network")?, x.get("tsapIdentifier")?) } else { let x = u.get("iP6Address")?; (x.get("network")?, x.get("tsapIdentifier")?) };
    let b = unhex(net.as_str()?).ok()?;
    let ip: IpAddr = match b.len() {
        4 => IpAddr::from(<[u8; 4]>::try_from(b.as_slice()).ok()?),
        16 => IpAddr::from(<[u8; 16]>::try_from(b.as_slice()).ok()?),
        _ => return None,
    };
    Some(SocketAddr::new(ip, u16::try_from(port.as_u64()?).ok()?))
}

// ───────── Fast Connect

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Codec {
    Pcmu,
    Pcma,
    H264,
}

/// One channel the caller proposed: whether the caller sends on it, its codec, its H.225.0 numbers
/// and addresses, and the structure itself (for the answer).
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

/// The proposals of a Setup's fastStart that this server can take.
pub fn proposals(fast_start: &[Value]) -> Vec<Proposal> {
    let mut out = Vec::new();
    for item in fast_start {
        let Some(bytes) = item.as_str().and_then(|h| unhex(h).ok()) else { continue };
        let Ok(olc) = schema().decode(OLC, &bytes) else { continue };
        let forward = &olc["forwardLogicalChannelParameters"];
        let reverse = olc.get("reverseLogicalChannelParameters");
        let (caller_sends, params) = match reverse {
            Some(r) if forward.pointer("/dataType/nullData").is_some() => (false, r),
            _ => (true, forward),
        };
        let Some(codec) = codec_of(&params["dataType"]) else { continue };
        let Some(h2250) = params.pointer("/multiplexParameters/h2250LogicalChannelParameters") else { continue };
        out.push(Proposal {
            caller_sends,
            codec,
            session: h2250["sessionID"].as_i64().unwrap_or(0),
            media: h2250.get("mediaChannel").and_then(from_h245_address),
            control: h2250.get("mediaControlChannel").and_then(from_h245_address),
            payload_type: h2250["dynamicRTPPayloadType"].as_u64().and_then(|p| u8::try_from(p).ok()),
            olc,
        });
    }
    out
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

// ───────── H.245 in the tunnel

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

/// What to do with one tunnelled H.245 message: the answers, keypad keys, whether to hang up.
#[derive(Default, Debug)]
pub struct H245Reply {
    pub answers: Vec<Value>,
    pub keys: Vec<char>,
    pub end: bool,
    pub got_capabilities: bool,
}

pub fn on_h245(m: &Value) -> H245Reply {
    let mut r = H245Reply::default();
    if let Some(req) = m.get("request") {
        if let Some(tcs) = req.get("terminalCapabilitySet") {
            r.got_capabilities = true;
            r.answers.push(json!({ "response": { "terminalCapabilitySetAck": { "sequenceNumber": tcs["sequenceNumber"].as_i64().unwrap_or(0) } } }));
        } else if req.get("masterSlaveDetermination").is_some() {
            // This side's terminal type is the lowest: the room system is master.
            r.answers.push(json!({ "response": { "masterSlaveDeterminationAck": { "decision": { "master": null } } } }));
        } else if let Some(rt) = req.get("roundTripDelayRequest") {
            r.answers.push(json!({ "response": { "roundTripDelayResponse": { "sequenceNumber": rt["sequenceNumber"].as_i64().unwrap_or(0) } } }));
        } else if let Some(olc) = req.get("openLogicalChannel") {
            // Channels outside Fast Connect are not opened.
            r.answers.push(json!({ "response": { "openLogicalChannelReject": { "forwardLogicalChannelNumber": olc["forwardLogicalChannelNumber"].as_i64().unwrap_or(1), "cause": { "unspecified": null } } } }));
        }
    } else if let Some(ui) = m.pointer("/indication/userInput") {
        let text = ui.get("alphanumeric").and_then(|x| x.as_str()).or_else(|| ui.pointer("/signal/signalType").and_then(|x| x.as_str())).unwrap_or("");
        r.keys.extend(text.chars().filter(|c| c.is_ascii_digit() || *c == '*' || *c == '#'));
    } else if m.pointer("/command/endSessionCommand").is_some() {
        r.end = true;
    }
    r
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
            match s.read(&mut chunk) {
                Ok(0) => return Err(()),
                Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => return Ok(None),
                Err(_) => return Err(()),
            }
        }
    }
}

/// Accepts calls until the server's sockets change (`generation`); calls under way go on.
pub fn run_h323(hub: Arc<Hub>, listener: TcpListener, generation: u64) {
    let _ = listener.set_nonblocking(true);
    while hub.generation.load(Ordering::SeqCst) == generation {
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

fn call(hub: &Arc<Hub>, mut s: TcpStream) -> Result<(), String> {
    let peer = s.peer_addr().map_err(|e| e.to_string())?;
    let local_ip = s.local_addr().map_err(|e| e.to_string())?.ip();
    // Behind NAT the settings name the public address the room system sends media to.
    let public: IpAddr = hub.cfg().sip_address.parse().ok().filter(|a: &IpAddr| a.is_ipv4() == local_ip.is_ipv4()).unwrap_or(local_ip);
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
    let crv = setup.crv;
    let (_, body) = setup.body().filter(|(k, _)| *k == "setup").ok_or("not a Setup")?;
    let body = body.clone();
    let call_id = body.pointer("/callIdentifier/guid").cloned().unwrap_or_else(|| Value::from("00".repeat(16)));
    let conference = body["conferenceID"].clone();
    let send = |s: &mut TcpStream, k: u8, ies: &[(u8, Vec<u8>)], name: &str, value: Value, h245: &[Value]| -> Result<(), String> {
        let msg = build_q931(crv, true, k, ies, Some(&uu(name, value, h245)?))?;
        s.write_all(&msg).map_err(|e| e.to_string())
    };
    let release = |s: &mut TcpStream, reason: &str| {
        let _ = send(s, kind::RELEASE_COMPLETE, &[(IE_CAUSE, vec![0x80, 0x90])], "releaseComplete", json!({ "protocolIdentifier": H225_PROTOCOL, "reason": { reason: null }, "callIdentifier": { "guid": call_id } }), &[]);
    };
    let base = || json!({ "protocolIdentifier": H225_PROTOCOL, "destinationInfo": endpoint(), "callIdentifier": { "guid": call_id }, "multipleCalls": false, "maintainConnection": false });
    let fast: Vec<Value> = body["fastStart"].as_array().cloned().unwrap_or_default();
    let Some(chosen) = choose(&proposals(&fast)) else {
        hub.log.warn(format!("H.323 call from {peer}: no Fast Connect with G.711; refused"));
        release(&mut s, "undefinedReason");
        return Ok(());
    };
    send(&mut s, kind::CALL_PROCEEDING, &[], "callProceeding", base(), &[])?;
    // The sockets: sound, and video when both sides have it.
    let cfg = hub.cfg();
    let rtp = crate::sip::rtp_socket(local_ip, cfg.rtp_port_min, cfg.rtp_port_max).map_err(|e| e.to_string())?;
    let audio_here = SocketAddr::new(public, rtp.local_addr().map_err(|e| e.to_string())?.port());
    let mut answers = vec![hex(&answer(&chosen.audio_in, audio_here, 0)?), hex(&answer(&chosen.audio_out, audio_here, 101)?)];
    let mut video = None;
    if let (Some(vin), Some(vout)) = (&chosen.video_in, &chosen.video_out) {
        if let Ok(vsock) = crate::sip::rtp_socket(local_ip, cfg.rtp_port_min, cfg.rtp_port_max) {
            let video_here = SocketAddr::new(public, vsock.local_addr().map(|a| a.port()).unwrap_or(0));
            let remote = vout.media.unwrap();
            let offer = crate::sipvideo::VideoOffer { port: remote.port(), ip: Some(remote.ip()), pt: Some(vin.payload_type.unwrap_or(96)), first: 96, rtcp_mux: true };
            if let Some(mut line) = VideoLine::new(vsock, &offer, remote.ip()) {
                if let Some(c) = vin.control {
                    line.rtcp = c;
                }
                line.pt_out = Some(vout.payload_type.unwrap_or(96));
                answers.push(hex(&answer(vin, video_here, 0)?));
                answers.push(hex(&answer(vout, video_here, 102)?));
                video = Some(line);
            }
        }
    }
    // H.245 that came with the Setup, then this side's capabilities.
    let mut first: Vec<Value> = Vec::new();
    let (keys_tx, keys_rx) = channel::<char>();
    for m in setup.h245() {
        let r = on_h245(&m);
        first.extend(r.answers);
        for k in r.keys {
            let _ = keys_tx.send(k);
        }
    }
    first.push(capabilities(1));
    let mut connect = base();
    connect["conferenceID"] = conference;
    connect["fastStart"] = Value::from(answers);
    send(&mut s, kind::CONNECT, &[], "connect", connect, &first)?;
    let (plan_code, plan_pass, name) = plan_and_name(&body, &setup);
    hub.log.info(format!("H.323 call from {peer} ({name})"));
    // The line: the same as a phone's.
    let remote = chosen.audio_out.media.unwrap();
    let pt = if chosen.audio_in.codec == Codec::Pcmu { 0 } else { 8 };
    let (etx, erx) = channel();
    let (hangup_tx, hangup_rx) = channel::<()>();
    let ended = Arc::new(AtomicBool::new(false));
    let (h, e) = (hub.clone(), ended.clone());
    let addr = peer.ip().to_string();
    std::thread::spawn(move || {
        let line = Line { hub: h, rtp, remote, pt, dtmf: 101, events: erx, dialog: Hangup::Signal(hangup_tx), acked: Arc::new(AtomicBool::new(true)), dial_key: String::new(), video, keys: Some(keys_rx) };
        line.run(plan_code, plan_pass, name, addr);
        e.store(true, Ordering::Relaxed);
    });
    // Signalling until one side hangs up.
    loop {
        if hangup_rx.try_recv().is_ok() {
            let end = json!({ "command": { "endSessionCommand": { "disconnect": null } } });
            let _ = send(&mut s, kind::FACILITY, &[], "empty", Value::Null, &[end]);
            release(&mut s, "undefinedReason");
            break;
        }
        if ended.load(Ordering::Relaxed) {
            release(&mut s, "undefinedReason");
            break;
        }
        match frames.next(&mut s) {
            Ok(Some(f)) => {
                let Ok(q) = parse_q931(&f) else { continue };
                let mut replies = Vec::new();
                let mut end = q.kind == kind::RELEASE_COMPLETE;
                for m in q.h245() {
                    let r = on_h245(&m);
                    replies.extend(r.answers);
                    for k in r.keys {
                        let _ = keys_tx.send(k);
                    }
                    end |= r.end;
                }
                if q.kind == kind::STATUS_ENQUIRY {
                    // Call state 10: active.
                    let _ = send(&mut s, kind::STATUS, &[(IE_CAUSE, vec![0x80, 0x9e]), (IE_CALL_STATE, vec![0x0a])], "status", json!({ "protocolIdentifier": H225_PROTOCOL, "callIdentifier": { "guid": call_id } }), &[]);
                }
                if !replies.is_empty() && !end {
                    let _ = send(&mut s, kind::FACILITY, &[], "empty", Value::Null, &replies);
                }
                if end {
                    let _ = etx.send(CallEvent::Bye);
                    if q.kind != kind::RELEASE_COMPLETE {
                        release(&mut s, "undefinedReason");
                    }
                    break;
                }
            }
            Ok(None) => {}
            Err(()) => {
                let _ = etx.send(CallEvent::Bye);
                break;
            }
        }
    }
    Ok(())
}

/// A room system's messages, as the tests send them.
pub mod sample {
    use super::*;

    /// A room system's fastStart: G.711 µ-law and A-law both ways, H.264 both ways.
    pub fn offer(media_ip: [u8; 4], audio_port: u16, video_port: u16) -> Vec<Value> {
        let addr = |port: u16| h245_address(SocketAddr::from((media_ip, port)));
        let h2250 = |session: i64, media: Option<u16>, control: u16, pt: Option<u8>| {
            let mut h = json!({ "sessionID": session, "mediaControlChannel": addr(control) });
            if let Some(m) = media {
                h["mediaChannel"] = addr(m);
            }
            if let Some(p) = pt {
                h["dynamicRTPPayloadType"] = Value::from(p);
            }
            json!({ "h2250LogicalChannelParameters": h })
        };
        let sends = |n: i64, data: Value, session: i64, control: u16, pt: Option<u8>| json!({ "forwardLogicalChannelNumber": n, "forwardLogicalChannelParameters": { "dataType": data, "multiplexParameters": h2250(session, None, control, pt) } });
        let receives = |n: i64, data: Value, session: i64, media: u16, pt: Option<u8>| json!({ "forwardLogicalChannelNumber": n, "forwardLogicalChannelParameters": { "dataType": { "nullData": null }, "multiplexParameters": { "none": null } }, "reverseLogicalChannelParameters": { "dataType": data, "multiplexParameters": h2250(session, Some(media), media + 1, pt) } });
        let video = json!({ "videoData": { "genericVideoCapability": h264_capability() } });
        [
            receives(1, json!({ "audioData": { "g711Ulaw64k": 20 } }), 1, audio_port, None),
            receives(2, json!({ "audioData": { "g711Alaw64k": 20 } }), 1, audio_port, None),
            sends(3, json!({ "audioData": { "g711Ulaw64k": 20 } }), 1, audio_port + 1, None),
            sends(4, json!({ "audioData": { "g711Alaw64k": 20 } }), 1, audio_port + 1, None),
            receives(5, video.clone(), 2, video_port, Some(109)),
            sends(6, video, 2, video_port + 1, Some(109)),
        ]
        .iter()
        .map(|o| Value::from(hex(&schema().encode(OLC, o).unwrap())))
        .collect()
    }

    pub fn setup(alias: &str, fast: Vec<Value>, h245: &[Value]) -> Vec<u8> {
        let body = json!({
            "protocolIdentifier": H225_PROTOCOL,
            "sourceAddress": [{ "h323-ID": "Board room" }],
            "sourceInfo": { "terminal": {}, "mc": false, "undefinedNode": false },
            "destinationAddress": [{ "dialledDigits": alias }],
            "activeMC": false,
            "conferenceID": "0102030405060708090a0b0c0d0e0f10",
            "conferenceGoal": { "create": null },
            "callType": { "pointToPoint": null },
            "callIdentifier": { "guid": "a1a2a3a4a5a6a7a8a9aaabacadaeafb0" },
            "fastStart": fast,
            "mediaWaitForConnect": false, "canOverlapSend": false, "multipleCalls": false, "maintainConnection": false,
        });
        build_q931(0x1234, false, kind::SETUP, &[(0x04, vec![0x88, 0x90, 0xa5]), (IE_DISPLAY, b"Board room".to_vec())], Some(&uu("setup", body, h245).unwrap())).unwrap()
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
        let (vin, vout) = (c.video_in.unwrap(), c.video_out.unwrap());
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
        assert!(choose(&proposals(&[])).is_none(), "no Fast Connect: refused");
    }

    /// Wireshark (when installed) reads every message this side sends, and the Setup the tests send.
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
        let mut first = on_h245(&msd).answers;
        first.push(capabilities(1));
        let sent: Vec<(bool, Vec<u8>)> = vec![
            (false, setup("1234567890*42", offer([10, 0, 0, 7], 5000, 5010), &[capabilities(1), msd.clone()])),
            (true, build_q931(0x1234, true, kind::CALL_PROCEEDING, &[], Some(&uu("callProceeding", base(), &[]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::CONNECT, &[], Some(&uu("connect", connect, &first).unwrap())).unwrap()),
            (false, build_q931(0x1234, false, kind::FACILITY, &[], Some(&uu("empty", Value::Null, &[json!({ "indication": { "userInput": { "signal": { "signalType": "5", "duration": 100 } } } })]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::STATUS, &[(IE_CAUSE, vec![0x80, 0x9e]), (IE_CALL_STATE, vec![0x0a])], Some(&uu("status", json!({ "protocolIdentifier": H225_PROTOCOL, "callIdentifier": { "guid": guid } }), &[]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::FACILITY, &[], Some(&uu("empty", Value::Null, &[json!({ "command": { "endSessionCommand": { "disconnect": null } } })]).unwrap())).unwrap()),
            (true, build_q931(0x1234, true, kind::RELEASE_COMPLETE, &[(IE_CAUSE, vec![0x80, 0x90])], Some(&uu("releaseComplete", json!({ "protocolIdentifier": H225_PROTOCOL, "reason": { "undefinedReason": null }, "callIdentifier": { "guid": guid } }), &[]).unwrap())).unwrap()),
        ];
        let dir = std::env::temp_dir().join(format!("mymeet-h323-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // One packet each, the room system's to port 1720 ("I") and the answers back ("O").
        let mut dump = String::new();
        for (from_server, bytes) in &sent {
            dump.push_str(if *from_server { "O\n" } else { "I\n" });
            for (i, chunk) in bytes.chunks(16).enumerate() {
                dump.push_str(&format!("{:06x} {}\n", i * 16, chunk.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ")));
            }
        }
        std::fs::write(dir.join("call.txt"), dump).unwrap();
        let ok = std::process::Command::new(&text2pcap).args(["-q", "-D", "-T", "1720,50000"]).arg(dir.join("call.txt")).arg(dir.join("call.pcap")).status().unwrap();
        assert!(ok.success());
        let out = std::process::Command::new(&tshark).args(["-n", "-V", "-r"]).arg(dir.join("call.pcap")).output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        let _ = std::fs::remove_dir_all(&dir);
        if std::env::var_os("H323_DUMP").is_some() { std::fs::write(std::env::temp_dir().join("h323-tshark.txt"), &text).unwrap(); }
        assert!(!text.contains("Malformed") && !text.contains("[Expert Info (Error"), "{text}");
        for want in ["h323-message-body: setup", "h323-message-body: callProceeding", "h323-message-body: connect", "h323-message-body: releaseComplete", "terminalCapabilitySet", "masterSlaveDeterminationAck", "endSessionCommand", "signalType: 5", "g711Ulaw64k", "genericVideoCapability", "tsapIdentifier: 7000", "tsapIdentifier: 5000", "dialledDigits: 1234567890*42", "productId: MyNetMeetingServer"] {
            assert!(text.contains(want), "Wireshark does not show {want:?}:\n{text}");
        }
    }

    #[test]
    fn tunnelled_h245() {
        let tcs = capabilities(7);
        let b = schema().encode(MSC, &tcs).unwrap();
        assert_eq!(schema().decode(MSC, &b).unwrap(), tcs);
        let r = on_h245(&tcs);
        assert!(r.got_capabilities);
        assert_eq!(r.answers, vec![json!({ "response": { "terminalCapabilitySetAck": { "sequenceNumber": 7 } } })]);
        let msd = json!({ "request": { "masterSlaveDetermination": { "terminalType": 50, "statusDeterminationNumber": 12345 } } });
        assert_eq!(on_h245(&msd).answers[0].pointer("/response/masterSlaveDeterminationAck/decision"), Some(&json!({ "master": null })));
        let keys = |m: Value| on_h245(&schema().decode(MSC, &schema().encode(MSC, &m).unwrap()).unwrap()).keys;
        assert_eq!(keys(json!({ "indication": { "userInput": { "alphanumeric": "12#" } } })), vec!['1', '2', '#']);
        assert_eq!(keys(json!({ "indication": { "userInput": { "signal": { "signalType": "*", "duration": 100 } } } })), vec!['*']);
        assert!(on_h245(&json!({ "command": { "endSessionCommand": { "disconnect": null } } })).end);
        // A Q.931 message with tunnelled H.245 round-trips.
        let msg = build_q931(9, true, kind::FACILITY, &[], Some(&uu("empty", Value::Null, std::slice::from_ref(&msd)).unwrap())).unwrap();
        let q = parse_q931(&msg[4..]).unwrap();
        assert!(q.from_called);
        assert_eq!(q.h245(), vec![msd]);
    }
}
