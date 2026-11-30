//! The journal and snapshot methods of the file system browser (see the CONTRACT in mod.rs):
//! `fsJournal` (NTFS $LogFile / $UsnJrnl, ext3/4 jbd2, HFS+ journal; FAT and exFAT have none), `fsJournalInode`
//! (the journal copies of an ext inode), `fsSnapshots` and `fsSnapshotOpen` (NTFS volume shadow copies).
use super::{detect, hfsj, jbd2, ntfslog, volume, vss, Fs, Vol};
use crate::doc::Bytes;
use crate::util::{Args, Progress};
use serde_json::{json, Value};

const MAX_ITEMS: usize = 512;

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02X}")).collect::<Vec<_>>().join(" ")
}

fn kv(list: Vec<(&str, String)>) -> Value {
    Value::Array(list.into_iter().map(|(k, v)| json!([k, v])).collect())
}

/// The page of rows `start..start + count` of the ones that pass the filter, with the total.
fn page<T>(rows: &[T], args: &Value, keep: impl Fn(&T) -> bool, row: impl Fn(&T) -> Value) -> (usize, usize, Vec<Value>) {
    let count = args.u64_or("count", 100).clamp(1, 1000) as usize;
    let kept: Vec<&T> = rows.iter().filter(|r| keep(r)).collect();
    let start = (args.u64_or("start", 0) as usize).min(kept.len().saturating_sub(1) / count * count);
    (kept.len(), start, kept.iter().skip(start).take(count).map(|r| row(r)).collect())
}

pub fn journal(src: &dyn Bytes, args: &Value, progress: &mut Progress) -> Result<Value, String> {
    super::viewed(src, args, |s| journal_in(s, args, progress))
}

fn journal_in(src: &dyn Bytes, args: &Value, progress: &mut Progress) -> Result<Value, String> {
    let (vol, fs) = volume(src, args)?;
    let kinds: Vec<&str> = match fs {
        Fs::Ntfs => vec!["logfile", "usn"],
        Fs::Ext(_) => vec!["jbd2"],
        Fs::Hfs(_) => vec!["hfs"],
        _ => vec![],
    };
    let empty = |kind: &str, note: &str, arg: String, summary: Value| json!({ "fs": fs.id(), "kinds": kinds, "kind": kind, "note": note, "noteArg": arg, "summary": summary, "total": 0, "start": 0, "rows": [] });
    if kinds.is_empty() {
        return Ok(empty("none", "noJournal", String::new(), json!([])));
    }
    let kind = args.str_or("kind", kinds[0]);
    if !kinds.contains(&kind) {
        return Err(format!("a {} volume has no {kind} journal", fs.id()));
    }
    let filter = args.str_or("filter", "").trim().to_lowercase();
    let has = |s: &str| filter.is_empty() || s.to_lowercase().contains(&filter);
    let done = |summary: Value, (total, start, rows): (usize, usize, Vec<Value>)| json!({ "fs": fs.id(), "kinds": kinds, "kind": kind, "note": "", "noteArg": "", "summary": summary, "total": total, "start": start, "rows": rows });
    match kind {
        "logfile" => {
            let Some(lf) = ntfslog::logfile(&vol, progress)? else { return Ok(empty(kind, "noLogFile", String::new(), json!([]))) };
            let mut s = Vec::new();
            for (i, r) in lf.restarts.iter().enumerate() {
                let clients: Vec<String> = r.clients.iter().map(|c| format!("{} (oldest LSN {}, restart LSN {})", c.0, c.1, c.2)).collect();
                s.push((if i == 0 { "Restart page 1" } else { "Restart page 2" }, format!("{} v{} at {:#x}: current LSN {}, flags {:#x}, clients: {}", r.magic, r.version, r.at.max(0), r.current_lsn, r.flags, clients.join(", "))));
            }
            if let Some(r) = lf.restarts.first() {
                s.push(("System page size", r.sys_page.to_string()));
                s.push(("Log page size", r.log_page.to_string()));
                s.push(("Sequence number bits", r.seq_bits.to_string()));
                s.push(("Log file size (restart area)", r.file_size.to_string()));
            }
            s.push(("$LogFile size", lf.size.to_string()));
            s.push(("Log record pages", lf.pages.to_string()));
            s.push(("Log records", lf.records.len().to_string()));
            let rows = page(
                &lf.records,
                args,
                |r| has(&format!("{} {} {} {} {}", r.lsn, ntfslog::op_name(r.redo), ntfslog::op_name(r.undo), r.record.map(|n| n.to_string()).unwrap_or_default(), r.txn)),
                |r| json!({
                    "lsn": r.lsn, "prevLsn": r.prev, "undoNextLsn": r.undo_next, "type": if r.kind == 2 { "restart" } else { "client" }, "txn": r.txn, "flags": r.flags,
                    "redo": ntfslog::op_name(r.redo), "undo": ntfslog::op_name(r.undo), "redoOp": r.redo, "undoOp": r.undo, "record": r.record,
                    "attr": r.attr_type.map(ntfslog::attr_name).unwrap_or(""), "targetAttr": r.target_attr, "vcn": r.vcn, "clusterOffset": r.cbo,
                    "recordOffset": r.rec_off, "attrOffset": r.attr_off, "redoLength": r.redo_len, "undoLength": r.undo_len, "lcns": r.lcns,
                    "length": r.length, "at": if r.at >= 0 { json!(r.at) } else { Value::Null }, "data": hex(&r.redo_data[..r.redo_data.len().min(32)]),
                }),
            );
            Ok(done(kv(s), rows))
        }
        "usn" => {
            let Some(u) = ntfslog::usn(&vol, progress)? else { return Ok(empty(kind, "noUsn", String::new(), json!([]))) };
            let mut s = vec![("$J size", u.size.to_string()), ("$J allocated", u.allocated.to_string())];
            if let Some((max, delta, id, low)) = u.max {
                s.push(("Maximum size", max.to_string()));
                s.push(("Allocation delta", delta.to_string()));
                s.push(("Journal id", format!("{id:016X}")));
                s.push(("Lowest valid USN", low.to_string()));
            }
            s.push(("Records", u.records.len().to_string()));
            let rows = page(
                &u.records,
                args,
                |r| has(&format!("{} {} {} {}", r.name, ntfslog::reasons(r.reason).join(" "), r.file, r.usn)),
                |r| json!({
                    "usn": r.usn, "time": r.time_text(), "reason": ntfslog::reasons(r.reason), "reasonFlags": r.reason, "name": r.name, "file": r.file,
                    "parent": r.parent, "attributes": r.attributes, "version": format!("{}.{}", r.major, r.minor), "source": r.source, "security": r.security,
                    "extents": r.extents.iter().map(|e| json!([e.0, e.1])).collect::<Vec<_>>(), "at": if r.at >= 0 { json!(r.at) } else { Value::Null },
                }),
            );
            Ok(done(kv(s), rows))
        }
        "jbd2" => {
            let j = match jbd2::open(src, vol.base, progress)? {
                jbd2::Found::Journal(j) => j,
                jbd2::Found::None => return Ok(empty(kind, "noJournal", String::new(), json!([]))),
                jbd2::Found::External(u) => return Ok(empty(kind, "externalJournal", u.clone(), kv(vec![("External journal UUID", u)]))),
            };
            let sb = &j.sb;
            let location = match j.location {
                "inode" => format!("inode {}", j.inode),
                "device" => "this volume is a journal device".to_string(),
                _ => format!("journal device at {:#x}", j.device.unwrap_or(0)),
            };
            let s = vec![
                ("Location", location),
                ("Superblock", format!("v{} at {:#x}", sb.version, j.sb_at)),
                ("Block size", sb.bs.to_string()),
                ("Length (blocks)", sb.maxlen.to_string()),
                ("First log block", sb.first.to_string()),
                ("First transaction sequence", sb.sequence.to_string()),
                ("Log start (0 = clean)", sb.start.to_string()),
                ("Errno", sb.errno.to_string()),
                ("Features", sb.features().join(", ")),
                ("Feature flags (compat / incompat / ro)", format!("{:#x} / {:#x} / {:#x}", sb.compat, sb.incompat, sb.ro)),
                ("Tag size", sb.tag.to_string()),
                ("UUID", sb.uuid.clone()),
                ("Users", sb.users.to_string()),
                ("Transactions", j.txns.len().to_string()),
            ];
            let l = &j.layout;
            let rows = page(
                &j.txns,
                args,
                |t| has(&t.seq.to_string()) || t.tags.iter().any(|x| has(&x.fs_block.to_string()) || has(jbd2::what(l, x.fs_block).0)),
                |t| {
                    let items: Vec<Value> = t.tags.iter().take(MAX_ITEMS).map(|x| {
                        let (w, g, ino) = jbd2::what(l, x.fs_block);
                        json!({ "block": x.fs_block, "journal": x.jblock, "at": x.at, "size": sb.bs, "what": w, "group": g, "inodes": ino.map(|(a, b)| json!([a, b])), "escaped": x.flags & 1 != 0, "deleted": x.flags & 4 != 0 })
                    }).collect();
                    let mut ranges: Vec<(u64, u64)> = t.tags.iter().filter_map(|x| jbd2::what(l, x.fs_block).2).collect();
                    ranges.sort_unstable();
                    ranges.dedup();
                    let state = if t.commit.is_none() { "incomplete" } else if sb.start != 0 && t.seq >= sb.sequence { "replay" } else { "committed" };
                    json!({
                        "seq": t.seq, "commit": t.commit_text(), "commitNs": t.commit.map(|c| c.1), "state": state, "descriptors": t.descriptors, "blocks": t.tags.len(),
                        "revoked": t.revoked.len(), "revokedBlocks": t.revoked.iter().take(64).collect::<Vec<_>>(), "first": t.first, "commitBlock": t.commit_at,
                        "inodes": ranges.iter().take(64).map(|r| json!([r.0, r.1])).collect::<Vec<_>>(), "items": items, "more": t.tags.len().saturating_sub(MAX_ITEMS),
                    })
                },
            );
            Ok(done(kv(s), rows))
        }
        "hfs" => {
            let j = match hfsj::open(&vol)? {
                hfsj::Found::Journal(j) => j,
                hfsj::Found::NotJournaled => return Ok(empty(kind, "notJournaled", String::new(), json!([]))),
                hfsj::Found::External(f) => return Ok(empty(kind, "externalJournal", format!("{f:#x}"), kv(vec![("Journal info flags", format!("{f:#x}"))]))),
            };
            let s = vec![
                ("Byte order", if j.big_endian { "big-endian" } else { "little-endian" }.to_string()),
                ("Journal info block", j.info_block.to_string()),
                ("Journal info flags", format!("{:#x}", j.flags)),
                ("Journal offset", format!("{:#x}", j.offset)),
                ("Journal size", j.size.to_string()),
                ("Start", format!("{:#x}", j.start)),
                ("End", format!("{:#x}", j.end)),
                ("Block list header size", j.blhdr_size.to_string()),
                ("Sector size (jhdr_size, unit of block numbers)", j.jhdr_size.to_string()),
                ("Block list layout", if j.layout == "xnu" { "macOS (first-header flag, sequence numbers)" } else { "TN1150 (chained by binfo[0].next)" }.to_string()),
                ("Sequence", j.sequence.to_string()),
                ("Header checksum", format!("{:#010x}", j.checksum)),
                ("Transactions", j.txns.len().to_string()),
            ];
            let indexed: Vec<(usize, &hfsj::HTxn)> = j.txns.iter().enumerate().collect();
            let rows = page(
                &indexed,
                args,
                |(i, t)| has(&(i + 1).to_string()) || t.seq.is_some_and(|s| has(&s.to_string())) || t.blocks.iter().any(|b| has(b.what) || has(&b.block.to_string())),
                |(i, t)| json!({
                    "index": i + 1, "seq": t.seq, "lists": t.lists, "bytes": t.bytes, "at": t.at, "blocks": t.blocks.len(),
                    "items": t.blocks.iter().take(MAX_ITEMS).map(|b| json!({ "sector": b.sector, "block": b.block, "size": b.size, "at": b.at, "target": b.target, "what": b.what })).collect::<Vec<_>>(),
                    "more": t.blocks.len().saturating_sub(MAX_ITEMS),
                }),
            );
            Ok(done(kv(s), rows))
        }
        _ => unreachable!(),
    }
}

fn inode_kind(mode: u16) -> &'static str {
    match mode & 0xF000 {
        0x4000 => "dir",
        0x8000 => "file",
        0xA000 => "symlink",
        0 => "",
        _ => "other",
    }
}

/// `fsJournalInode {offset, inode}`: the journal copies of an ext inode, oldest first, then its current state.
pub fn journal_inode(src: &dyn Bytes, args: &Value) -> Result<Value, String> {
    let (vol, fs) = volume(src, args)?;
    if !matches!(fs, Fs::Ext(_)) {
        return Err("only ext3 / ext4 journals hold inode copies".into());
    }
    let n = args.u64_req("inode")?;
    let j = match jbd2::open(src, vol.base, &mut crate::util::no_progress())? {
        jbd2::Found::Journal(j) => j,
        _ => return Err("this ext volume has no readable journal".into()),
    };
    let t = |s: u32| super::unix_text(s as i64);
    let versions: Vec<Value> = jbd2::inode_versions(src, vol.base, &j, n)?
        .iter()
        .map(|v| json!({
            "seq": v.seq, "commit": v.commit, "at": v.at, "mode": v.mode, "kind": inode_kind(v.mode), "size": v.size, "links": v.links,
            "atime": t(v.atime), "ctime": t(v.ctime), "mtime": t(v.mtime), "dtime": t(v.dtime), "deleted": v.dtime != 0 || (v.links == 0 && v.mode != 0), "flags": v.flags,
        }))
        .collect();
    Ok(json!({ "fs": fs.id(), "inode": n, "versions": versions }))
}

fn snapshot_json(i: usize, s: &vss::Store) -> Value {
    let (blocks, overlays, forwarders) = s.summary();
    json!({
        "index": i, "created": s.created_text(), "shadowId": s.shadow_id, "setId": s.set_id, "storeId": s.store_id, "volumeSize": s.volume_size,
        "context": s.context, "attributes": s.attributes, "machine": s.machine, "service": s.service, "blocks": blocks, "overlays": overlays, "forwarders": forwarders,
        "bitmap": s.bitmap.is_some(), "previousBitmap": s.prev_bitmap.is_some(), "ranges": s.ranges.len(),
        "freeBlocks": s.bitmap.as_ref().map(|b| b.iter().map(|x| x.count_ones() as u64).sum::<u64>()),
    })
}

/// `fsSnapshots {offset}`: the volume shadow copies of the volume (oldest first).
pub fn snapshots(src: &dyn Bytes, args: &Value) -> Result<Value, String> {
    let base = args.u64_or("offset", 0);
    if base >= src.len() {
        return Err("the offset is past the end of the data".into());
    }
    let vol = Vol { src, base };
    let fs = detect(src, base);
    let Some(c) = vss::catalog(&vol)? else {
        return Ok(json!({ "fs": fs.id(), "present": false, "note": if fs == Fs::Ntfs { "noShadowCopies" } else { "ntfsOnly" }, "snapshots": [] }));
    };
    Ok(json!({
        "fs": fs.id(), "present": true, "note": if c.stores.is_empty() { "noShadowCopies" } else { "" }, "version": c.version, "catalog": c.catalog_at,
        "maxSize": c.max_size, "volumeId": c.volume_id, "storageId": c.storage_id,
        "snapshots": c.stores.iter().enumerate().map(|(i, s)| snapshot_json(i, s)).collect::<Vec<_>>(),
    }))
}

/// `fsSnapshotOpen {offset, snapshot}`: one shadow copy, its file system info and root folder (the methods fsList /
/// fsFile / fsRead / fsInfo then take the same `snapshot`).
pub fn snapshot_open(src: &dyn Bytes, args: &Value) -> Result<Value, String> {
    let index = args.u64_req("snapshot")? as usize;
    let vol = Vol { src, base: args.u64_or("offset", 0) };
    let c = vss::catalog(&vol)?.ok_or("this volume has no shadow copies")?;
    let s = c.stores.get(index).ok_or_else(|| format!("no shadow copy {index}"))?;
    let mut a = args.clone();
    if let Some(m) = a.as_object_mut() {
        m.remove("dir");
    }
    Ok(json!({ "snapshot": snapshot_json(index, s), "info": super::info(src, &a)?, "list": super::list(src, &a)? }))
}
