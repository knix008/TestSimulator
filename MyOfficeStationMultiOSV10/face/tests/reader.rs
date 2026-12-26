//! Real networks, real faces: register somebody, know them on another picture, refuse a stranger.
use face::{reader::{Care, Reader, NOT_ALIVE}, Engine};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use terminal::device::{Device, Keep};

fn file(n: &str) -> Vec<u8> { std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../test/faces").join(n)).unwrap() }

#[test]
fn register_know_and_refuse() {
    let engine = Arc::new(Engine::new().unwrap());
    let device = Device::new("T", "Face", None, 1, Keep::default());
    let (now, told) = (Arc::new(Mutex::new(file("a1.jpg"))), Arc::new(Mutex::new(vec![])));
    let (shown, heard) = (now.clone(), told.clone());
    let r = Reader::start(engine.clone(), device.clone(), Care { level: 0.45, alive: false },
        Box::new(move |n| { std::thread::sleep(Duration::from_millis(20)); Ok((n + 1, Arc::new(shown.lock().unwrap().clone()))) }),
        Arc::new(move |k, v| if k != "look" { heard.lock().unwrap().push((k.to_string(), v)) }));
    let next = |what: &str| { let end = Instant::now() + Duration::from_secs(30); loop { if let Some(x) = told.lock().unwrap().pop() { return x } assert!(Instant::now() < end, "waited in vain: {what}"); std::thread::sleep(Duration::from_millis(20)) } };
    let show = |f: &str| { *now.lock().unwrap() = file("nobody.jpg"); std::thread::sleep(Duration::from_millis(1700)); told.lock().unwrap().clear(); *now.lock().unwrap() = file(f) };

    let (k, v) = next("a stranger at first");
    assert_eq!((k.as_str(), v["event"].as_u64()), ("visit", Some(27)));
    r.register("5001", "Collins", Duration::from_secs(20));
    let (k, v) = next("registered");
    assert_eq!((k.as_str(), v["pin"].as_str()), ("registered", Some("5001")), "{v}");
    // Another year, another light.
    show("a2.jpg");
    let (_, v) = next("known");
    assert_eq!((v["event"].as_u64(), v["name"].as_str()), (Some(0), Some("Collins")), "{v}");
    show("b1.jpg");
    assert_eq!(next("the other one").1["event"], 27);
    // The same face under another name.
    show("a1.jpg");
    next("known again");
    r.register("5002", "Somebody", Duration::from_secs(20));
    let (_, v) = next("refused");
    assert_eq!((v["error"].as_str(), v["name"].as_str()), (Some("face-known"), Some("Collins")));
    *now.lock().unwrap() = file("nobody.jpg");
    r.register("5003", "Nobody", Duration::from_millis(600));
    assert_eq!(next("too late").1["error"], "face-time");
    assert!(face::reader::of_photo(&engine, &file("nobody.jpg")).is_none() && face::reader::of_photo(&engine, b"no picture").is_none());
    r.stop();
}

/// A photo held before the camera is recognized, asked to turn, and stays outside.
#[test]
fn a_photo_does_not_open() {
    let engine = Arc::new(Engine::new().unwrap());
    let device = Device::new("T", "Face", None, 1, Keep::default());
    device.register("5001", "Collins", face::reader::of_photo(&engine, &file("a1.jpg")).unwrap(), &file("a1.jpg"));
    let (told, asked) = (Arc::new(Mutex::new(vec![])), Arc::new(Mutex::new(false)));
    let (t, a) = (told.clone(), asked.clone());
    let photo = Arc::new(file("a1.jpg"));
    let r = Reader::start(engine, device, Care { level: 0.45, alive: true }, Box::new(move |n| { std::thread::sleep(Duration::from_millis(20)); Ok((n + 1, photo.clone())) }),
        Arc::new(move |k, v| if k == "visit" { t.lock().unwrap().push(v["event"].as_u64()) } else if v["ask"] == "left" || v["ask"] == "right" { *a.lock().unwrap() = true }));
    let end = Instant::now() + Duration::from_secs(40);
    while told.lock().unwrap().is_empty() && Instant::now() < end { std::thread::sleep(Duration::from_millis(50)) }
    assert_eq!((told.lock().unwrap().clone(), *asked.lock().unwrap()), (vec![Some(u64::from(NOT_ALIVE))], true));
    r.stop();
}
