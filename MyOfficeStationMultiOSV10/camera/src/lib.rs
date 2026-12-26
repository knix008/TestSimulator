//! A webcam as an ONVIF camera: device and media service, snapshot, RTSP stream, discovery,
//! and a small page of its own on this computer.
pub mod rtsp;
pub mod settings;
pub mod source;

use net::http::{Listener, Request, Response};
use net::onvif::{escape, DEVICE, GROUP, MEDIA};
use source::Source;
use std::net::UdpSocket;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub struct Camera {
    pub name: String,
    pub user: String,
    pub password: String,
    pub source: Arc<Source>,
    nonce: String,
    ports: OnceLock<(u16, u16)>,
    /// Who used the camera: (address, how) → when last.
    lookers: Mutex<HashMap<(String, &'static str), Instant>>,
}

const PAGE: &str = include_str!("page.html");

fn soap(status: u16, body: &str) -> Response {
    Response::new(status, "application/soap+xml; charset=utf-8", format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://www.w3.org/2003/05/soap-envelope\" xmlns:t=\"{DEVICE}\" xmlns:m=\"{MEDIA}\" xmlns:x=\"http://www.onvif.org/ver10/schema\" xmlns:e=\"http://www.onvif.org/ver10/error\"><s:Body>{body}</s:Body></s:Envelope>"))
}
fn fault(status: u16, code: &str, why: &str) -> Response {
    soap(status, &format!("<s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>e:{code}</s:Value></s:Subcode></s:Code><s:Reason><s:Text xml:lang=\"en\">{why}</s:Text></s:Reason></s:Fault>"))
}

impl Camera {
    pub fn new(name: &str, user: &str, password: &str, source: &str, size: (u32, u32)) -> Arc<Camera> {
        Arc::new(Camera { name: name.into(), user: user.into(), password: password.into(), source: Source::new(source, size), lookers: Mutex::default(), nonce: net::hex(&net::random::<16>()), ports: OnceLock::new() })
    }

    pub(crate) fn seen(&self, who: &str, how: &'static str) {
        let mut all = self.lookers.lock().unwrap_or_else(|e| e.into_inner());
        all.insert((who.into(), how), Instant::now());
        all.retain(|_, at| at.elapsed() < Duration::from_secs(600));
    }
    /// Who used the camera in the last ten minutes: (address, how, seconds ago), the newest first.
    pub fn lookers(&self) -> Vec<(String, &'static str, u64)> {
        let mut all: Vec<_> = self.lookers.lock().unwrap_or_else(|e| e.into_inner()).iter().map(|((w, h), at)| (w.clone(), *h, at.elapsed().as_secs())).filter(|x| x.2 < 600).collect();
        all.sort_by(|a, b| (a.2, &a.0, a.1).cmp(&(b.2, &b.0, b.1)));
        all
    }

    fn signed(&self, d: &roxmltree::Document) -> bool {
        use base64::Engine;
        let t = |k: &str| net::onvif::text(d, k).unwrap_or_default();
        let (created, nonce) = (t("Created"), base64::engine::general_purpose::STANDARD.decode(t("Nonce")).unwrap_or_default());
        let fresh = chrono::DateTime::parse_from_rfc3339(&created).is_ok_and(|c| (chrono::Utc::now() - c.to_utc()).num_seconds().abs() < 300);
        fresh && t("Username") == self.user && t("Password") == net::onvif::password_digest(&nonce, &created, &self.password)
    }

    fn onvif(&self, r: &Request) -> Response {
        let text = String::from_utf8_lossy(&r.body);
        let Ok(d) = roxmltree::Document::parse(&text) else { return fault(400, "WellFormed", "not XML") };
        let Some(ask) = d.descendants().find(|n| n.tag_name().name() == "Body").and_then(|b| b.first_element_child()) else { return fault(400, "WellFormed", "no request") };
        let what = ask.tag_name().name();
        let (http, rtsp) = *self.ports.get().unwrap_or(&(0, 0));
        // As the caller knows this computer.
        let host = r.header("host").rsplit_once(':').map_or(r.header("host"), |x| x.0).to_string();
        let host = if host.is_empty() { "127.0.0.1".to_string() } else { escape(&host) };
        let service = format!("http://{host}:{http}/onvif/service");
        if what == "GetSystemDateAndTime" {
            use chrono::{Datelike, Timelike};
            let n = chrono::Utc::now();
            return soap(200, &format!("<t:GetSystemDateAndTimeResponse><t:SystemDateAndTime><x:DateTimeType>NTP</x:DateTimeType><x:DaylightSavings>false</x:DaylightSavings><x:UTCDateTime><x:Time><x:Hour>{}</x:Hour><x:Minute>{}</x:Minute><x:Second>{}</x:Second></x:Time><x:Date><x:Year>{}</x:Year><x:Month>{}</x:Month><x:Day>{}</x:Day></x:Date></x:UTCDateTime></t:SystemDateAndTime></t:GetSystemDateAndTimeResponse>", n.hour(), n.minute(), n.second(), n.year(), n.month(), n.day()));
        }
        if !self.signed(&d) { return fault(400, "NotAuthorized", "Sender not authorized") }
        self.seen(&r.peer, "ONVIF");
        let (w, h) = self.source.size();
        let encoder = format!("<x:Name>JPEG</x:Name><x:UseCount>1</x:UseCount><x:Encoding>JPEG</x:Encoding><x:Resolution><x:Width>{w}</x:Width><x:Height>{h}</x:Height></x:Resolution><x:Quality>75</x:Quality><x:RateControl><x:FrameRateLimit>15</x:FrameRateLimit><x:EncodingInterval>1</x:EncodingInterval><x:BitrateLimit>8192</x:BitrateLimit></x:RateControl><x:Multicast><x:Address><x:Type>IPv4</x:Type><x:IPv4Address>0.0.0.0</x:IPv4Address></x:Address><x:Port>0</x:Port><x:TTL>0</x:TTL><x:AutoStart>false</x:AutoStart></x:Multicast><x:SessionTimeout>PT60S</x:SessionTimeout>");
        let video = format!("<x:Name>Video</x:Name><x:UseCount>1</x:UseCount><x:SourceToken>source</x:SourceToken><x:Bounds x=\"0\" y=\"0\" width=\"{w}\" height=\"{h}\"/>");
        let profile = |tag: &str| format!("<{tag} token=\"main\" fixed=\"true\"><x:Name>main</x:Name><x:VideoSourceConfiguration token=\"video\">{video}</x:VideoSourceConfiguration><x:VideoEncoderConfiguration token=\"jpeg\">{encoder}</x:VideoEncoderConfiguration></{tag}>");
        let uri = |tag: &str, u: String| format!("<m:{tag}><m:MediaUri><x:Uri>{u}</x:Uri><x:InvalidAfterConnect>false</x:InvalidAfterConnect><x:InvalidAfterReboot>false</x:InvalidAfterReboot><x:Timeout>PT0S</x:Timeout></m:MediaUri></m:{tag}>");
        soap(200, &match what {
            "GetDeviceInformation" => format!("<t:GetDeviceInformationResponse><t:Manufacturer>MyOfficeStation</t:Manufacturer><t:Model>Webcam</t:Model><t:FirmwareVersion>{}</t:FirmwareVersion><t:SerialNumber>1</t:SerialNumber><t:HardwareId>webcam</t:HardwareId></t:GetDeviceInformationResponse>", env!("CARGO_PKG_VERSION")),
            "GetCapabilities" => format!("<t:GetCapabilitiesResponse><t:Capabilities><x:Device><x:XAddr>{service}</x:XAddr></x:Device><x:Media><x:XAddr>{service}</x:XAddr><x:StreamingCapabilities><x:RTPMulticast>false</x:RTPMulticast><x:RTP_TCP>true</x:RTP_TCP><x:RTP_RTSP_TCP>true</x:RTP_RTSP_TCP></x:StreamingCapabilities></x:Media></t:Capabilities></t:GetCapabilitiesResponse>"),
            "GetServices" => format!("<t:GetServicesResponse>{}</t:GetServicesResponse>", [DEVICE, MEDIA].map(|n| format!("<t:Service><t:Namespace>{n}</t:Namespace><t:XAddr>{service}</t:XAddr><t:Version><x:Major>2</x:Major><x:Minor>0</x:Minor></t:Version></t:Service>")).concat()),
            "GetScopes" => format!("<t:GetScopesResponse>{}</t:GetScopesResponse>", self.scopes().split(' ').map(|s| format!("<t:Scopes><x:ScopeDef>Fixed</x:ScopeDef><x:ScopeItem>{s}</x:ScopeItem></t:Scopes>")).collect::<String>()),
            "GetProfiles" => format!("<m:GetProfilesResponse>{}</m:GetProfilesResponse>", profile("m:Profiles")),
            "GetProfile" => format!("<m:GetProfileResponse>{}</m:GetProfileResponse>", profile("m:Profile")),
            "GetVideoSources" => format!("<m:GetVideoSourcesResponse><m:VideoSources token=\"source\"><x:Framerate>15</x:Framerate><x:Resolution><x:Width>{w}</x:Width><x:Height>{h}</x:Height></x:Resolution></m:VideoSources></m:GetVideoSourcesResponse>"),
            "GetVideoEncoderConfigurations" => format!("<m:GetVideoEncoderConfigurationsResponse><m:Configurations token=\"jpeg\">{encoder}</m:Configurations></m:GetVideoEncoderConfigurationsResponse>"),
            "GetVideoSourceConfigurations" => format!("<m:GetVideoSourceConfigurationsResponse><m:Configurations token=\"video\">{video}</m:Configurations></m:GetVideoSourceConfigurationsResponse>"),
            "GetSnapshotUri" => uri("GetSnapshotUriResponse", format!("http://{host}:{http}/snapshot.jpg")),
            "GetStreamUri" => uri("GetStreamUriResponse", format!("rtsp://{host}:{rtsp}/live")),
            _ => return fault(400, "ActionNotSupported", "not supported"),
        })
    }
    fn scopes(&self) -> String {
        let name: String = self.name.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
        format!("onvif://www.onvif.org/type/video_encoder onvif://www.onvif.org/Profile/Streaming onvif://www.onvif.org/name/{name}")
    }

    fn answer(&self, r: Request) -> Response {
        let picture = || self.source.next(0).map_or_else(|e| Response::text(503, e), |(_, j)| Response::new(200, "image/jpeg", j.as_slice()));
        let here = r.peer == "127.0.0.1" || r.peer == "::1";
        match r.path.as_str() {
            "onvif/service" | "onvif/device_service" => self.onvif(&r),
            "snapshot.jpg" if net::digest::check(r.header("authorization"), "camera", &self.nonce, &self.user, &self.password, "GET") => { self.seen(&r.peer, "ONVIF"); picture() }
            "snapshot.jpg" => { let mut a = Response::text(401, "sign in"); a.extra = format!("WWW-Authenticate: {}\r\n", net::digest::challenge("camera", &self.nonce)); a }
            // The page is for whoever sits at this computer. The Host line keeps other sites' pages out.
            "" if here && self.local(&r) => {
                let (http, rtsp) = *self.ports.get().unwrap_or(&(0, 0));
                let own = net::http::addresses().into_iter().next().unwrap_or_else(|| "127.0.0.1".into());
                let mut t = PAGE.to_string();
                for (k, v) in [("{name}", self.name.as_str()), ("{user}", &self.user), ("{password}", &self.password), ("{onvif}", &format!("http://{own}:{http}/onvif/device_service")), ("{rtsp}", &format!("rtsp://{own}:{rtsp}/live"))] { t = t.replace(k, &escape(v)) }
                Response::new(200, "text/html; charset=utf-8", t)
            }
            "preview.jpg" if here && self.local(&r) => picture(),
            _ => Response::text(404, "not found"),
        }
    }
    fn local(&self, r: &Request) -> bool { matches!(r.header("host").rsplit_once(':').map(|x| x.0), Some("127.0.0.1" | "localhost")) }
}

/// Answers "which cameras are there?" in the network, until `stop` is set.
fn discovery(cam: Arc<Camera>, stop: Arc<AtomicBool>) -> std::io::Result<()> {
    use socket2::{Domain, Protocol, Socket, Type};
    let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    s.set_reuse_address(true)?;
    s.bind(&std::net::SocketAddr::from(([0, 0, 0, 0], GROUP.1)).into())?;
    let s: UdpSocket = s.into();
    for a in net::http::addresses().iter().filter_map(|a| a.parse().ok()).chain([std::net::Ipv4Addr::UNSPECIFIED]) { let _ = s.join_multicast_v4(&GROUP.0, &a); }
    s.set_read_timeout(Some(Duration::from_millis(400)))?;
    let h = net::hex(&net::random::<16>());
    let own = format!("urn:uuid:{}-{}-4{}-8{}-{}", &h[..8], &h[8..12], &h[13..16], &h[17..20], &h[20..]);
    std::thread::spawn(move || {
        let mut buf = [0u8; 65_536];
        while !stop.load(Ordering::SeqCst) {
            let Ok((n, from)) = s.recv_from(&mut buf) else { continue };
            let t = String::from_utf8_lossy(&buf[..n]);
            let Ok(d) = roxmltree::Document::parse(&t) else { continue };
            if !d.descendants().any(|n| n.tag_name().name() == "Probe") || net::onvif::text(&d, "Types").is_some_and(|t| !t.is_empty() && !t.contains("NetworkVideoTransmitter") && !t.contains("Device")) { continue }
            let id = net::onvif::text(&d, "MessageID").unwrap_or_default();
            // The address of ours that this caller reaches.
            let me = UdpSocket::bind("0.0.0.0:0").and_then(|u| { u.connect(from)?; u.local_addr() }).map_or("127.0.0.1".into(), |a| a.ip().to_string());
            let port = cam.ports.get().map_or(0, |p| p.0);
            let m = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><e:Envelope xmlns:e=\"http://www.w3.org/2003/05/soap-envelope\" xmlns:w=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\" xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\" xmlns:dn=\"http://www.onvif.org/ver10/network/wsdl\"><e:Header><w:MessageID>urn:uuid:{}</w:MessageID><w:RelatesTo>{}</w:RelatesTo><w:To>http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</w:To><w:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/ProbeMatches</w:Action></e:Header><e:Body><d:ProbeMatches><d:ProbeMatch><w:EndpointReference><w:Address>{own}</w:Address></w:EndpointReference><d:Types>dn:NetworkVideoTransmitter</d:Types><d:Scopes>{}</d:Scopes><d:XAddrs>http://{me}:{port}/onvif/device_service</d:XAddrs><d:MetadataVersion>1</d:MetadataVersion></d:ProbeMatch></d:ProbeMatches></e:Body></e:Envelope>", net::hex(&net::random::<16>()), escape(&id), cam.scopes());
            let _ = s.send_to(m.as_bytes(), from);
        }
    });
    Ok(())
}

/// The camera at work, until this is dropped: then the ports and the webcam are free again.
pub struct Service {
    pub camera: Arc<Camera>,
    pub http: u16,
    pub rtsp: u16,
    stop: Arc<AtomicBool>,
    _http: Listener,
}
impl Service {
    /// `found`: answers searches in the network.
    pub fn start(camera: Arc<Camera>, host: &str, http: u16, rtsp: u16, found: bool) -> std::io::Result<Service> {
        // The ports of a service that has just ended are free a moment later.
        fn soon<T>(f: impl Fn() -> std::io::Result<T>) -> std::io::Result<T> {
            let end = Instant::now() + Duration::from_secs(2);
            loop { match f() { Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && Instant::now() < end => std::thread::sleep(Duration::from_millis(80)), r => return r } }
        }
        let stop = Arc::new(AtomicBool::new(false));
        let l = soon(|| { let c = camera.clone(); net::http::start(host, http, Arc::new(move |r| c.answer(r))) })?;
        let rtsp = soon(|| rtsp::start(host, rtsp, camera.clone(), stop.clone()))?;
        let _ = camera.ports.set((l.port, rtsp));
        if found { if let Err(e) = discovery(camera.clone(), stop.clone()) { eprintln!("discovery is off: {e}") } }
        Ok(Service { camera, http: l.port, rtsp, stop, _http: l })
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.camera.source.stop();
        let _ = std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], self.rtsp).into(), Duration::from_millis(300));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn an_onvif_client_gets_a_picture() {
        let s = Service::start(Camera::new("현관 cam", "admin", "secret", "test", source::SIZE), "127.0.0.1", 0, 0, false).unwrap();
        let http = s.http;
        assert!(s.camera.lookers().is_empty());
        let at = format!("http://127.0.0.1:{http}/onvif/device_service");
        assert_eq!(net::onvif::describe(&at, "admin", "wrong").unwrap_err(), "camera-refused");
        let c = net::onvif::describe(&at, "admin", "secret").unwrap();
        assert!(c.stream.starts_with("rtsp://127.0.0.1:") && c.model.contains("Webcam"));
        let get = |p| net::client::get_signed(&c.snapshot, "admin", p, Duration::from_secs(9)).unwrap();
        assert_eq!(get("wrong").status, 401);
        let p = get("secret");
        assert_eq!((p.status, p.kind.as_str()), (200, "image/jpeg"));
        assert_eq!(image::load_from_memory(&p.body).unwrap().width(), 640);
        assert_eq!(s.camera.lookers()[0].1, "ONVIF");
        // Ended, then again at the same place with another password, as the window does it.
        drop(s);
        let s = Service::start(Camera::new("c", "admin", "other", "test", (320, 240)), "127.0.0.1", http, 0, false).unwrap();
        assert_eq!(net::onvif::describe(&at, "admin", "secret").unwrap_err(), "camera-refused");
        let c = net::onvif::describe(&at, "admin", "other").unwrap();
        assert_eq!(image::load_from_memory(&net::client::get_signed(&c.snapshot, "admin", "other", Duration::from_secs(9)).unwrap().body).unwrap().width(), 320);
        drop(s);
    }

    #[test]
    fn pictures_fit_rtp() {
        let s = Source::new("test", source::SIZE);
        let (_, j) = s.next(0).unwrap();
        let p = rtsp::parts(&j).expect("a JPEG that RTP can carry");
        let mut seq = 0;
        let all = rtsp::packets(&p, &mut seq, 0, 1);
        assert!(all.iter().all(|b| b.len() <= 1400) && all.last().unwrap()[1] & 0x80 != 0);
    }

    #[test]
    fn the_stream_needs_the_password() {
        let service = Service::start(Camera::new("c", "admin", "secret", "test", source::SIZE), "127.0.0.1", 0, 0, false).unwrap();
        let mut s = std::net::TcpStream::connect(("127.0.0.1", service.rtsp)).unwrap();
        s.write_all(b"DESCRIBE rtsp://x/live RTSP/1.0\r\nCSeq: 1\r\n\r\n").unwrap();
        let mut b = [0u8; 400];
        let n = s.read(&mut b).unwrap();
        assert!(String::from_utf8_lossy(&b[..n]).starts_with("RTSP/1.0 401"));
    }
}
