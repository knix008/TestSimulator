//! MyVNCClient's engine: an RFB (VNC) viewer.
//!
//! - protocol 3.3, 3.7 and 3.8; security None, VNC, Tight, VeNCrypt (X509 with TLS, Plain) and
//!   RSA-AES (128 and 256 bits, whole session or login only);
//! - encodings Raw, CopyRect, RRE, CoRRE, Hextile, Zlib, Tight (JPEG, PNG, palette, gradient),
//!   TRLE and ZRLE; pseudo-encodings for the pointer's shape and position, screen size changes,
//!   the desktop name, LastRect, Fence, continuous updates, extended clipboard and key positions;
//! - 24-, 16- and 8-bit colour and the 256-colour map;
//! - file transfer, chat, the clipboard both ways, screenshots;
//! - the address book with connection files, the known servers, listening mode, repeaters.

pub mod addressbook;
pub mod autoquality;
pub mod decode;
pub mod files;
pub mod framebuffer;
pub mod handshake;
pub mod knownhosts;
pub mod listen;
pub mod options;
pub mod pixels;
pub mod proto;
pub mod rsaaes;
pub mod session;
pub mod tls;
pub mod transport;
pub mod util;
pub mod vncauth;

pub use session::{Event, Host, Session};
