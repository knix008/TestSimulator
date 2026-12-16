//! GLX: programs draw OpenGL themselves (in software, with their own library) and send finished pictures.
//! The server tells which kinds of windows there are and keeps the numbers of contexts and drawables.
use crate::ext::*;
use crate::server::*;
use crate::wire::*;

pub enum Thing {
    Context { config: u32, screen: u32 },
    /// A drawable made from a window or a pixmap, with its size.
    Drawable { config: u32, of: u32 },
}

const CONFIG: u32 = 0x100;
const BAD_CONTEXT: u8 = ERR_GLX;
const BAD_FB_CONFIG: u8 = ERR_GLX + 9;

struct Config {
    id: u32,
    visual: u32,
    alpha: u32,
    double: bool,
    depth: u32,
    stencil: u32,
}

fn configs() -> Vec<Config> {
    let mut v = vec![];
    for (visual, alpha) in [(VIS24, 0), (VIS32, 8)] {
        for double in [true, false] {
            for (depth, stencil) in [(24, 8), (0, 0)] {
                v.push(Config { id: CONFIG + v.len() as u32, visual, alpha, double, depth, stencil });
            }
        }
    }
    v
}

const CLIENT_EXTENSIONS: &str = "GLX_ARB_create_context GLX_ARB_create_context_profile GLX_EXT_create_context_es_profile GLX_EXT_create_context_es2_profile GLX_ARB_get_proc_address GLX_ARB_multisample GLX_EXT_visual_info GLX_EXT_visual_rating GLX_EXT_import_context GLX_SGIX_fbconfig GLX_OML_swap_method GLX_SGI_make_current_read";

impl Server {
    fn gl_drawable_size(&self, id: u32) -> (i32, i32) {
        let of = match self.ext.glx.get(&id) {
            Some(Thing::Drawable { of, .. }) => *of,
            _ => id,
        };
        if let Some(w) = self.wins.get(&of) {
            return (w.w, w.h);
        }
        self.pixmaps.get(&of).map_or((0, 0), |p| {
            let s = p.s.lock().unwrap();
            (s.w, s.h)
        })
    }

    fn new_context(&mut self, c: u32, id: u32, config: u32, screen: u32) -> XResult {
        self.fresh(c, id)?;
        self.ext.glx.insert(id, Thing::Context { config, screen });
        Ok(())
    }

    pub fn glx_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            // Drawing through the server: programs draw directly, so there is nothing to carry out.
            1 | 2 => {}
            3 => {
                let (id, visual, screen) = (r.u32()?, r.u32()?, r.u32()?);
                let config = configs().iter().find(|k| k.visual == visual).map_or(CONFIG, |k| k.id);
                self.new_context(c, id, config, screen)?;
            }
            4 => {
                let id = r.u32()?;
                self.ext.glx.remove(&id).ok_or(XErr(BAD_CONTEXT, id))?;
            }
            5 | 26 => self.reply(c, 0, |r| {
                r.u32(1);
            }),
            6 => self.reply(c, 0, |r| {
                r.u8(1);
            }),
            7 => self.reply(c, 0, |r| {
                r.u32(1).u32(4);
            }),
            8..=12 | 16 | 20 | 33 | 35 => {}
            13 => {
                r.skip(8)?;
                let (of, id) = (r.u32()?, r.u32()?);
                self.fresh(c, id)?;
                self.drawable_depth(of)?;
                self.ext.glx.insert(id, Thing::Drawable { config: CONFIG, of });
            }
            22 | 31 => {
                r.skip(4)?;
                let (config, of, id) = (r.u32()?, r.u32()?, r.u32()?);
                self.fresh(c, id)?;
                self.drawable_depth(of)?;
                self.ext.glx.insert(id, Thing::Drawable { config, of });
            }
            15 | 23 | 32 => {
                let id = r.u32()?;
                self.ext.glx.remove(&id);
            }
            14 => {
                let all = configs();
                self.reply(c, 0, |r| {
                    r.u32(all.len() as u32).u32(18 + 10).zero(16);
                    for k in &all {
                        for v in [k.visual, 4, 1, 8, 8, 8, k.alpha, 0, 0, 0, 0, k.double as u32, 0, 24 + k.alpha, k.depth, k.stencil, 0, 0] {
                            r.u32(v);
                        }
                        // No caveat, not transparent.
                        for v in [0x20, 0x8000, 0x23, 0x8000, 0x186a1, 0, 0x186a0, 0, 0, 0] {
                            r.u32(v);
                        }
                    }
                });
            }
            17 => return Err(XErr(ERR_GLX + 8, r.u32()?)),
            18 | 19 => {
                r.skip(4)?;
                let what = if minor == 19 { r.u32()? } else { 3 };
                let s = match what {
                    1 => crate::server::VENDOR,
                    2 => "1.4",
                    _ => CLIENT_EXTENSIONS,
                };
                self.reply(c, 0, |r| {
                    r.u32(0).u32(s.len() as u32 + 1).zero(16).bytes(s.as_bytes()).u8(0);
                });
            }
            21 => {
                let all = configs();
                self.reply(c, 0, |r| {
                    let list = |k: &Config| -> Vec<(u32, u32)> {
                        vec![
                            (0x8013, k.id), (0x800b, k.visual), (0x22, 0x8002), (0x8012, 1), (0x8010, 7), (0x8011, 1), (0x2, 24 + k.alpha), (0x3, 0), (0x5, k.double as u32), (0x6, 0), (0x7, 0),
                            (0x8, 8), (0x9, 8), (0xa, 8), (0xb, k.alpha), (0xc, k.depth), (0xd, k.stencil), (0xe, 0), (0xf, 0), (0x10, 0), (0x11, 0), (0x20, 0x8000), (0x23, 0x8000),
                            (0x8016, 16384), (0x8017, 16384), (0x8018, 16384 * 16384), (0x186a0, 0), (0x186a1, 0),
                        ]
                    };
                    let n = list(&all[0]).len();
                    r.u32(all.len() as u32).u32(n as u32).zero(16);
                    all.iter().flat_map(list).for_each(|(k, v)| {
                        r.u32(k).u32(v);
                    });
                });
            }
            24 => {
                let (id, config, screen) = (r.u32()?, r.u32()?, r.u32()?);
                self.gl_config(config)?;
                self.new_context(c, id, config, screen)?;
            }
            25 => {
                let id = r.u32()?;
                let Some(Thing::Context { config, screen }) = self.ext.glx.get(&id) else { return Err(XErr(BAD_CONTEXT, id)) };
                let v = [(0x8013, *config), (0x8011, 0x8014), (0x800c, *screen)];
                self.reply(c, 0, |r| {
                    r.u32(v.len() as u32).zero(20);
                    v.iter().for_each(|a| {
                        r.u32(a.0).u32(a.1);
                    });
                });
            }
            27 => {
                r.skip(4)?;
                let (config, id, n) = (r.u32()?, r.u32()?, r.u32()?);
                self.fresh(c, id)?;
                let (mut w, mut h) = (1, 1);
                for _ in 0..n.min(64) {
                    let (k, v) = (r.u32()?, r.u32()?);
                    match k {
                        0x8041 => w = v.clamp(1, 16384) as i32,
                        0x8040 => h = v.clamp(1, 16384) as i32,
                        _ => {}
                    }
                }
                // Off-screen drawings live in a picture of their own.
                let depth = configs().iter().find(|k| k.id == config).map_or(24, |k| 24 + k.alpha as u8);
                self.pixmaps.insert(id, Pixmap { s: crate::surface::Surface::shared(w, h, depth) });
            }
            28 => {
                let id = r.u32()?;
                self.pixmaps.remove(&id);
            }
            29 => {
                let id = r.u32()?;
                let (w, h) = self.gl_drawable_size(id);
                let config = match self.ext.glx.get(&id) {
                    Some(Thing::Drawable { config, .. }) => *config,
                    _ => self.wins.get(&id).and_then(|w| configs().iter().find(|k| k.visual == w.visual).map(|k| k.id)).unwrap_or(CONFIG),
                };
                let v = [(0x801d, w as u32), (0x801e, h as u32), (0x8013, config), (0x801f, 0), (0x801b, 0), (0x800c, 0)];
                self.reply(c, 0, |r| {
                    r.u32(v.len() as u32).zero(20);
                    v.iter().for_each(|a| {
                        r.u32(a.0).u32(a.1);
                    });
                });
            }
            30 => {}
            34 => {
                let (id, config, screen) = (r.u32()?, r.u32()?, r.u32()?);
                if config != 0 {
                    self.gl_config(config)?;
                }
                self.new_context(c, id, config, screen)?;
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    fn gl_config(&self, id: u32) -> XResult {
        (id >= CONFIG && id < CONFIG + configs().len() as u32).then_some(()).ok_or(XErr(BAD_FB_CONFIG, id))
    }
}
