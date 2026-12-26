//! The desktop program itself, driven through its WebView2. It runs beside the user's own copy,
//! with ports, settings and browser data of its own.
use crate::test::{checks, Line};
use crate::{cdp, serve, util};
use anyhow::{bail, Result};
use std::time::{Duration, Instant};

pub fn run(shots: bool) -> Result<Vec<Line>> {
    if !cfg!(windows) {
        println!("The desktop window is driven on Windows only.");
        return Ok(vec![]);
    }
    serve::build(&["myofficestation", "cameraapp"])?;
    let folder = util::temp_dir("myofficestation-desktop")?;
    let r = drive(&folder, shots);
    // The browser inside lets go of its files a little later.
    cdp::sleep(900);
    let _ = std::fs::remove_dir_all(&folder);
    r
}

fn drive(folder: &std::path::Path, shots: bool) -> Result<Vec<Line>> {
    let (web, api, terminals, debug) = (serve::port()?, serve::port()?, serve::port()?, serve::port()?);
    let _w = serve::run("myofficestation-web", &["--port", &web.to_string(), "--page", &util::root().join("frontend").to_string_lossy()])?;
    serve::wait(web)?;
    let exe = ["MyOfficeStation", "myofficestation"].map(serve::built).into_iter().find(|e| e.exists()).ok_or_else(|| anyhow::anyhow!("no desktop program"))?;
    let mut app = serve::Running(util::command(&exe.to_string_lossy()).env("MYOFFICESTATION_PAGE", format!("http://127.0.0.1:{web}/")).env("MYOFFICESTATION_CONFIG_DIR", folder).env("MYOFFICESTATION_PORTS", format!("{api},{terminals}")).env("MYOFFICESTATION_DEBUG_PORT", debug.to_string()).spawn()?);
    let end = Instant::now() + Duration::from_secs(30);
    let mut p = loop {
        if let Some(p) = cdp::targets(debug).into_iter().find_map(|(_, ws)| cdp::Page::connect(&ws, "").ok()) { break p }
        if Instant::now() > end { bail!("the window does not appear") }
        cdp::sleep(150);
    };
    p.send("Page.enable", serde_json::json!({}))?;
    p.wait_for("window.__app && window.__app.ready", 30_000)?;
    let mut out = checks(&mut p, "desktop", "desktop/desktop.js", "", shots)?;
    // The camera program has fixed ports: when the user's own one runs, it is left alone.
    let camera_port = || std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], 8719).into(), Duration::from_millis(200)).is_ok();
    let own_camera = !camera_port();
    if own_camera {
        let start = Instant::now();
        std::fs::create_dir_all(folder.join("camera"))?;
        std::fs::write(folder.join("camera/camera.json"), r#"{"source":"test"}"#)?;
        let common = std::fs::read_to_string(util::root().join("test/pages/common.js"))?;
        let error = p.eval(&format!("{common}\nawait view('cameras'); act('webcam'); await wait('the picture', () => $('.cam img')?.naturalWidth === 640, 30000);")).err().map(|e| format!("{e:#}")).unwrap_or_default();
        out.push(Line { group: "desktop".into(), name: "one press starts the camera program and connects".into(), error, ms: start.elapsed().as_millis() });
    } else { println!("Port 8719 is in use: starting the camera program from the desktop is not tested.") }
    // Closing the window ends the server and the camera as well.
    let start = Instant::now();
    let _ = p.eval("window.__TAURI__.window.getCurrentWindow().close(); return 1;");
    let end = Instant::now() + Duration::from_secs(10);
    let mut error = String::new();
    while app.0.try_wait()?.is_none() || std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], api).into(), Duration::from_millis(200)).is_ok() || own_camera && camera_port() {
        if Instant::now() > end { error = "still running".into(); break }
        cdp::sleep(100);
    }
    out.push(Line { group: "desktop".into(), name: "closing ends server and camera too".into(), error, ms: start.elapsed().as_millis() });
    Ok(out)
}

/// The camera program's window with the test picture, and the station that connects to it by ONVIF.
pub fn camera(shots: bool) -> Result<Vec<Line>> {
    let folder = util::temp_dir("myofficestation-camera")?;
    let r = drive_camera(&folder, shots);
    cdp::sleep(900);
    let _ = std::fs::remove_dir_all(&folder);
    r
}

/// Starts the camera program with the test picture; answers it, its page and its ONVIF port.
pub fn open_camera(folder: &std::path::Path, page: &str) -> Result<(serve::Running, cdp::Page, u16)> {
    // Never the real webcam: a test must not watch anybody.
    std::fs::create_dir_all(folder.join("camera"))?;
    std::fs::write(folder.join("camera/camera.json"), r#"{"source":"test"}"#)?;
    let (http, rtsp, debug) = (serve::port()?, serve::port()?, serve::port()?);
    let app = serve::Running(util::command(&serve::built("MyOfficeStationCamera").to_string_lossy()).args(["--port", &http.to_string(), "--rtsp", &rtsp.to_string()]).env("MYOFFICESTATION_PAGE", page).env("MYOFFICESTATION_CONFIG_DIR", folder).env("MYOFFICESTATION_CAMERA_DEBUG_PORT", debug.to_string()).spawn()?);
    let end = Instant::now() + Duration::from_secs(30);
    let mut p = loop {
        if let Some(p) = cdp::targets(debug).into_iter().find_map(|(_, ws)| cdp::Page::connect(&ws, "").ok()) { break p }
        if Instant::now() > end { bail!("the window does not appear") }
        cdp::sleep(150);
    };
    p.send("Page.enable", serde_json::json!({}))?;
    p.wait_for("window.__app && window.__app.ready", 30_000)?;
    Ok((app, p, http))
}

fn drive_camera(folder: &std::path::Path, shots: bool) -> Result<Vec<Line>> {
    let group = "camera window";
    let station = serve::Station::start()?;
    let (mut app, mut p, http) = open_camera(folder, &station.url)?;
    let mut out = checks(&mut p, group, "desktop/camera.js", &util::root().join("test/faces").to_string_lossy(), shots)?;

    // As a terminal of the station: found there, approved, and from then on with the station's rights.
    let start = Instant::now();
    let common = std::fs::read_to_string(util::root().join("test/pages/common.js"))?;
    let (_browser, mut page) = cdp::Browser::launch(1440, 900)?;
    page.goto_app(&station.url)?;
    let faces = cdp::lit(&util::root().join("test/faces").to_string_lossy());
    let mut join = || -> Result<()> {
        page.eval(&format!("{common}\nawait setUp();"))?;
        p.eval(&format!("{common}\nok(await window.__app.change({{ mode: 'face', join: true, server: 'http://127.0.0.1:{}', source: 'file:' + {faces} + '/nobody.jpg' }}), 'not changed'); await wait('waiting for approval', async () => (await window.__TAURI__.core.invoke('state')).gate.link === 'waiting', 20000); await wait('said', () => /승인 대기/.test(text('.link')));", station.terminals))?;
        page.eval(&format!("{common}\nconst d = await wait('the terminal', async () => (await api('GET', 'devices')).find((x) => /^MOF/.test(x.sn))); await api('POST', `devices/${{d.sn}}/approve`, {{}}); const who = await wait('the person', async () => (await api('GET', 'people')).find((x) => x.pin === '5001' && x.face), 20000); eq(who.name, '김하늘', 'name'); const door = await wait('its door', async () => (await api('GET', 'doors')).find((x) => x.sn === d.sn || x.device === d.sn || x.device === d.id)); const g = await api('POST', 'groups', {{ name: 'Face', doors: [{{ door: door.id, schedule: 1 }}] }}); await api('PUT', `people/${{who.id}}`, {{ pin: who.pin, name: who.name, groups: [g.id], consent: true }});"))?;
        p.eval(&format!("{common}\nawait wait('connected', () => /서버 연결됨/.test(text('.link')), 15000); await sleep(1500); await window.__app.change({{ source: 'file:' + {faces} + '/a2.jpg' }}); await wait('welcome', () => /김하늘님, 어서 오세요/.test(text('#chin')), 25000);"))?;
        page.eval(&format!("{common}\nawait wait('the event', async () => (await api('GET', 'events?class=granted')).rows.some((e) => e.name === '김하늘' && e.method === 'face'), 15000);"))?;
        p.eval(&format!("{common}\nok(await window.__app.change({{ mode: 'camera', join: false, source: 'test' }}), 'not changed'); await wait('the picture', () => $('#screen img').naturalWidth === 1280, 15000);"))?;
        Ok(())
    };
    let error = join().err().map(|e| format!("{e:#}")).unwrap_or_default();
    out.push(Line { group: group.into(), name: "it works as a terminal of the station".into(), error, ms: start.elapsed().as_millis() });

    let start = Instant::now();
    let mut together = || -> Result<()> {
        page.eval(&format!("{common}\nawait api('POST', 'cameras', {{ name: 'Webcam', address: 'http://127.0.0.1:{http}/onvif/device_service', login: 'door', password: 'Better-1' }});\nawait view('cameras'); await wait('the picture in the station', () => $('.cam img')?.naturalWidth === 1280);"))?;
        p.eval("const wait = async (f) => { for (let i = 0; i < 200; i += 1) { if (f()) return; await new Promise((r) => setTimeout(r, 40)); } throw new Error('the station is not listed: ' + document.querySelector('.lookers').textContent); }; await wait(() => /ONVIF/.test(document.querySelector('.lookers').textContent));")?;
        // Closing the window while the station watches: the program asks first.
        p.eval("window.__TAURI__.window.getCurrentWindow().close(); return 1;")?;
        p.wait_for("document.querySelector('[data-dialog=in-use]')", 6000)?;
        if app.0.try_wait()?.is_some() { bail!("ended although it was in use") }
        if shots { p.picture(&util::root().join("test-results/camera-in-use.png"))? }
        let _ = p.eval("document.querySelector('[data-dialog=in-use] [data-b=end]').click(); return 1;");
        let end = Instant::now() + Duration::from_secs(10);
        while app.0.try_wait()?.is_none() { if Instant::now() > end { bail!("still running") } cdp::sleep(100) }
        Ok(())
    };
    let error = together().err().map(|e| format!("{e:#}")).unwrap_or_default();
    out.push(Line { group: group.into(), name: "the station connects by ONVIF; closing asks first".into(), error, ms: start.elapsed().as_millis() });
    Ok(out)
}
