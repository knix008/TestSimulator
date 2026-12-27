//! The pictures of the guide and the tutorial, taken from the running page → doc/images/{ko,en}/.
use crate::{cdp, serve, util};
use anyhow::{anyhow, Result};

pub fn run(args: &[String]) -> Result<()> {
    serve::build(&["station", "camera", "web", "cameraapp"])?;
    let done: Vec<Result<()>> = std::thread::scope(|s| ["ko", "en"].map(|l| s.spawn(move || language(l, args))).into_iter().map(|j| j.join().unwrap()).collect());
    done.into_iter().collect::<Result<()>>()?;
    if args.is_empty() || args.iter().any(|a| a == "camera-window") { camera_window()? }
    Ok(())
}

/// The window of the camera program, in both languages. The test picture stands for the webcam.
fn camera_window() -> Result<()> {
    let station = serve::Station::start()?;
    let folder = util::temp_dir("myofficestation-camera-shots")?;
    let take = || -> Result<()> {
        let (_app, mut p, http) = crate::desktop::open_camera(&folder, &station.url)?;
        for lang in ["ko", "en"] {
            p.eval(&format!("if (document.documentElement.lang !== '{lang}') document.querySelector('[data-act=language]').click(); window.__app.setLook?.({{ theme: 'light' }}); return 1;"))?;
            p.wait_for("!document.querySelector('#screen img').hidden && document.querySelector('#screen img').naturalWidth", 10_000)?;
            cdp::sleep(900);
            // The usual port, not the one of this run.
            p.eval(&format!("for (const i of document.querySelectorAll('[data-copy=onvif]')) i.value = i.value.replace('{http}', '8719'); for (const i of document.querySelectorAll('[data-copy=rtsp]')) i.value = i.value.replace(/:\\d+/, ':8554'); return 1;"))?;
            p.picture(&util::root().join(format!("doc/images/{lang}/camera-window.webp")))?;
            println!("  {lang}/camera-window.webp");
            for (act, id, file) in [("themes", ".menu.two", "camera-themes"), ("settings", "[data-dialog=settings]", "camera-settings")] {
                p.eval(&format!("document.body.dispatchEvent(new PointerEvent('pointerdown', {{ bubbles: true }})); document.querySelector('[data-act={act}]').click(); return 1;"))?;
                p.wait_for(&format!("document.querySelector('{id}')"), 5_000)?;
                cdp::sleep(300);
                p.picture(&util::root().join(format!("doc/images/{lang}/{file}.webp")))?;
            }
            p.eval("document.querySelector('[data-dialog=settings] [data-b=cancel]').click(); return 1;")?;
            // The other mode, and how somebody is registered in it.
            p.eval("document.querySelector('[data-act=mode-face]').click(); return 1;")?;
            p.wait_for("document.querySelector('#device.gate') && document.querySelector('.folk .hint') && !document.querySelector('#screen img').hidden", 20_000)?;
            cdp::sleep(600);
            p.eval("document.querySelector('[data-copy=sn]').value = 'MOF1A2B3C4D'; return 1;")?;
            p.picture(&util::root().join(format!("doc/images/{lang}/face-window.webp")))?;
            p.eval(&format!("document.querySelector('[data-act=register]').click(); await new Promise((r) => setTimeout(r, 300)); document.querySelector('[data-dialog=register] [data-k=name]').value = {}; document.querySelector('[data-dialog=register] [data-k=consent]').click(); return 1;", if lang == "ko" { "'김하늘'" } else { "'Sky Kim'" }))?;
            cdp::sleep(300);
            p.picture(&util::root().join(format!("doc/images/{lang}/face-register.webp")))?;
            p.eval("document.querySelector('[data-dialog=register] [data-b=cancel]').click(); document.querySelector('[data-act=mode-camera]').click(); return 1;")?;
            p.wait_for("document.querySelector('#device.cam') && !document.querySelector('#screen img').hidden", 20_000)?;
            println!("  {lang}/face-window.webp, face-register.webp");
        }
        Ok(())
    };
    let r = take();
    cdp::sleep(900);
    let _ = std::fs::remove_dir_all(&folder);
    r
}

fn language(lang: &str, only: &[String]) -> Result<()> {
    let station = serve::Station::start()?;
    let (_browser, mut p) = cdp::Browser::launch_in(lang, 1280, 800)?;
    let common = std::fs::read_to_string(util::root().join("test/pages/common.js"))?;
    let code = std::fs::read_to_string(util::root().join("xtask/src/shots.js"))?;
    p.goto_app(&station.url)?;
    p.eval(&format!("const CAMERA = {}, LANG = {};\n{common}\n{code}\nwindow.__shots = shots;", cdp::lit(&station.camera), cdp::lit(lang)))?;
    let names: Vec<String> = p.eval("return Object.keys(window.__shots);")?.as_array().ok_or_else(|| anyhow!("no pictures"))?.iter().filter_map(|v| v.as_str().map(String::from)).collect();
    let to = util::root().join("doc/images").join(lang);
    std::fs::create_dir_all(&to)?;
    for n in names {
        p.eval(&format!("await window.__shots[{}]();", cdp::lit(&n))).map_err(|e| anyhow!("{lang} {n}: {e}"))?;
        cdp::sleep(350);
        if only.is_empty() || only.contains(&n) {
            p.picture(&to.join(format!("{n}.webp")))?;
            println!("  {lang}/{n}.webp");
        }
    }
    Ok(())
}
