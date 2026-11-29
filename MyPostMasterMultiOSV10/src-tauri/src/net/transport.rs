//! Opening a connection with the phases timed separately: DNS, TCP (including a proxy tunnel), TLS.

use super::proxy::{http_connect, socks5_connect, ProxyConfig, ProxyKind};
use super::tls::{self, TlsInfo, TlsOptions};
use super::util::{err, io_err, ms_since, NetResult};
use std::net::{IpAddr, SocketAddr};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Instant;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::{TcpSocket, TcpStream};

pub trait Io: AsyncRead + AsyncWrite + Unpin + Send + 'static {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send + 'static> Io for T {}
pub type BoxIo = Box<dyn Io>;

/// A stream that first hands out bytes already read from it (after a proxy handshake).
pub struct Prefixed {
    pub prefix: Vec<u8>,
    pub inner: BoxIo,
}

impl AsyncRead for Prefixed {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        if !self.prefix.is_empty() {
            let n = self.prefix.len().min(buf.remaining());
            buf.put_slice(&self.prefix[..n]);
            self.prefix.drain(..n);
            return Poll::Ready(Ok(()));
        }
        Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}

impl AsyncWrite for Prefixed {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write(cx, buf)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

/// Counts open connections for net_stats while alive.
pub struct ConnGuard(Arc<AtomicUsize>);

impl ConnGuard {
    pub fn new(counter: &Arc<AtomicUsize>) -> ConnGuard {
        counter.fetch_add(1, Ordering::SeqCst);
        ConnGuard(counter.clone())
    }
}

impl Drop for ConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

pub struct ConnectParams<'a> {
    pub host: &'a str,
    pub port: u16,
    /// TLS options and the ALPN protocols to offer; None = plain TCP.
    pub tls: Option<(&'a TlsOptions, Vec<&'a str>)>,
    pub proxy: Option<&'a ProxyConfig>,
    /// Plain HTTP through an HTTP proxy: connect to the proxy only (absolute-form requests), no CONNECT.
    pub forward_http: bool,
    pub local_address: Option<&'a str>,
    pub no_delay: bool,
}

pub struct Connected {
    pub io: BoxIo,
    pub remote_address: String,
    pub local_address: String,
    pub dns: f64,
    pub tcp: f64,
    pub tls: f64,
    pub tls_info: Option<TlsInfo>,
    pub alpn: Option<String>,
    /// Requests must use the absolute form (forwarding HTTP proxy).
    pub forward_proxy: bool,
}

/// DNS lookup + TCP connect; returns the stream with the two times (ms).
async fn tcp_to(host: &str, port: u16, local: Option<&str>) -> NetResult<(TcpStream, f64, f64)> {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let t = Instant::now();
    let addrs: Vec<SocketAddr> = match bare.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, port)],
        Err(_) => tokio::net::lookup_host((bare, port))
            .await
            .map_err(|e| err("ENOTFOUND", format!("cannot resolve {bare}: {e}")))?
            .collect(),
    };
    let dns = ms_since(t);
    if addrs.is_empty() {
        return Err(err("ENOTFOUND", format!("{bare} has no address")));
    }
    let local_ip = match local.map(str::trim).filter(|s| !s.is_empty()) {
        Some(l) => Some(l.parse::<IpAddr>().map_err(|_| err("EINVAL", format!("invalid local address {l}")))?),
        None => None,
    };
    let t = Instant::now();
    let mut last = None;
    for addr in addrs.iter().filter(|a| local_ip.map(|l| l.is_ipv4() == a.is_ipv4()).unwrap_or(true)) {
        let attempt = match local_ip {
            Some(ip) => {
                let sock = if addr.is_ipv4() { TcpSocket::new_v4() } else { TcpSocket::new_v6() }.map_err(|e| io_err(&e, "socket"))?;
                sock.bind(SocketAddr::new(ip, 0)).map_err(|e| err("EINVAL", format!("cannot bind to {ip}: {e}")))?;
                sock.connect(*addr).await.map_err(|e| io_err(&e, &format!("connecting to {addr}")))
            }
            None => TcpStream::connect(*addr).await.map_err(|e| io_err(&e, &format!("connecting to {addr}"))),
        };
        match attempt {
            Ok(s) => return Ok((s, dns, ms_since(t))),
            Err(e) => last = Some(e),
        }
    }
    Err(last.unwrap_or_else(|| err("ECONNREFUSED", format!("no usable address for {bare}"))))
}

/// Connects (through the proxy if any) and runs the TLS handshake if asked, timing each phase.
pub async fn connect(p: ConnectParams<'_>) -> NetResult<Connected> {
    let target_host = p.host.trim_start_matches('[').trim_end_matches(']');
    let (s, mut dns, mut tcp) = match p.proxy {
        None => tcp_to(p.host, p.port, p.local_address).await?,
        Some(proxy) => tcp_to(&proxy.host, proxy.port, p.local_address).await.map_err(|e| {
            if e.code == "ENOTFOUND" || e.code == "ECONNREFUSED" {
                err("EPROXY", format!("proxy {}:{}: {}", proxy.host, proxy.port, e.msg))
            } else {
                e
            }
        })?,
    };
    let _ = s.set_nodelay(p.no_delay);
    let remote_address = s.peer_addr().map(|a| a.to_string()).unwrap_or_default();
    let local_address = s.local_addr().map(|a| a.to_string()).unwrap_or_default();
    let mut forward_proxy = false;
    let mut s = s;
    let io: BoxIo = match p.proxy {
        None => Box::new(s),
        Some(proxy) => {
            let t = Instant::now();
            let io: BoxIo = match proxy.kind {
                ProxyKind::Http if p.forward_http && p.tls.is_none() => {
                    forward_proxy = true;
                    Box::new(s)
                }
                ProxyKind::Http => {
                    let target = if target_host.contains(':') { format!("[{target_host}]:{}", p.port) } else { format!("{target_host}:{}", p.port) };
                    let rest = http_connect(&mut s, proxy, &target).await?;
                    if rest.is_empty() {
                        Box::new(s)
                    } else {
                        Box::new(Prefixed { prefix: rest, inner: Box::new(s) })
                    }
                }
                ProxyKind::Socks5h => {
                    socks5_connect(&mut s, proxy, target_host, p.port).await?;
                    Box::new(s)
                }
                ProxyKind::Socks5 => {
                    let td = Instant::now();
                    let ip = match target_host.parse::<IpAddr>() {
                        Ok(ip) => ip,
                        Err(_) => {
                            let found: Vec<SocketAddr> = tokio::net::lookup_host((target_host, p.port))
                                .await
                                .map_err(|e| err("ENOTFOUND", format!("cannot resolve {target_host}: {e}")))?
                                .collect();
                            // IPv4 first: more proxies handle it.
                            found.iter().find(|a| a.is_ipv4()).or(found.first()).ok_or_else(|| err("ENOTFOUND", format!("{target_host} has no address")))?.ip()
                        }
                    };
                    dns += ms_since(td);
                    socks5_connect(&mut s, proxy, &ip.to_string(), p.port).await?;
                    Box::new(s)
                }
            };
            tcp += ms_since(t);
            io
        }
    };
    let Some((tls_opts, alpn)) = p.tls else {
        return Ok(Connected { io, remote_address, local_address, dns, tcp, tls: 0.0, tls_info: None, alpn: None, forward_proxy });
    };
    let t = Instant::now();
    let setup = tls::setup(tls_opts, target_host, &alpn)?;
    let connector = tokio_rustls::TlsConnector::from(setup.config.clone());
    let stream = connector.connect(setup.server_name.clone(), io).await.map_err(|e| {
        let mapped = io_err(&e, "TLS handshake");
        if mapped.code == "ECONNRESET" || mapped.code == "EUNKNOWN" {
            err("ETLS", format!("TLS handshake failed: {e}"))
        } else {
            mapped
        }
    })?;
    let tls_ms = ms_since(t);
    let info = tls::info(stream.get_ref().1, &setup.auth_error);
    let alpn = info.alpn.clone();
    Ok(Connected { io: Box::new(stream), remote_address, local_address, dns, tcp, tls: tls_ms, tls_info: Some(info), alpn, forward_proxy })
}
