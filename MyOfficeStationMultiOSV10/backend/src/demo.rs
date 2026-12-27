//! Something to look at: invented people, groups, a virtual terminal and two weeks of events.
use crate::{db, fail, params, push, Fail, Station};
use serde_json::json;

impl Station {
    pub(crate) fn demo(&self, who: &str, ko: bool) -> Result<(), Fail> {
        if self.work(|c| Ok(db::number(c, "SELECT count(*) FROM people", ())?))? > 0 { return fail(409, "not-empty") }
        let l = |k: &'static str, e: &'static str| if ko { k } else { e };
        let sn = format!("VIRTUAL-{}", crate::secret::token()[..8].to_uppercase());
        self.add_virtual(&sn, l("가상 단말기", "Virtual terminal"), 4, false, who)?;
        let doors = [l("정문", "Main door"), l("연구소", "Laboratory"), l("서버실", "Server room"), l("창고", "Storage")];
        let door_ids = self.work(|c| {
            for (i, n) in doors.iter().enumerate() { c.execute("UPDATE doors SET name = ?3 WHERE sn = ?1 AND number = ?2", params![&sn, i + 1, *n])?; }
            Ok(db::rows(c, "SELECT id FROM doors WHERE sn = ?1 ORDER BY number", [&sn])?.iter().filter_map(|d| d["id"].as_i64()).collect::<Vec<_>>())
        })?;
        let work = json!([["08:00", "20:00"]]);
        let hours = self.schedule_save(0, &json!({ "name": l("근무 시간", "Working hours"), "days": [[], work, work, work, work, work, []] }), who)?["id"].clone();
        let all = self.group_save(0, &json!({ "name": l("전 직원", "Everybody"), "doors": [{ "door": door_ids[0], "schedule": 1 }, { "door": door_ids[3], "schedule": hours }] }), who)?["id"].clone();
        let lab = self.group_save(0, &json!({ "name": l("연구 구역", "Research area"), "doors": [{ "door": door_ids[1], "schedule": 1 }] }), who)?["id"].clone();
        let it = self.group_save(0, &json!({ "name": l("전산 구역", "IT area"), "doors": [{ "door": door_ids[2], "schedule": 1 }] }), who)?["id"].clone();
        let people = [("김하늘", "Hana Kim", "본사/기술본부/개발팀", "Head office/Technology/Development"), ("이도윤", "Leo Lee", "본사/기술본부/개발팀", "Head office/Technology/Development"), ("박서연", "Sue Park", "본사/기술본부/연구소", "Head office/Technology/Research"), ("최지호", "Jay Choi", "본사/기술본부/연구소", "Head office/Technology/Research"), ("정민서", "Mina Jung", "본사/경영지원본부/인사팀", "Head office/Administration/People"), ("한유진", "Eugene Han", "본사/영업본부/영업팀", "Head office/Business/Sales"), ("오시우", "Theo Oh", "본사/영업본부/영업팀", "Head office/Business/Sales"), ("윤채원", "Chae Yoon", "본사/경영지원본부/총무팀", "Head office/Administration/Office")];
        let titles = [("책임", "Lead"), ("선임", "Senior"), ("소장", "Head"), ("연구원", "Researcher"), ("팀장", "Manager"), ("팀장", "Manager"), ("대리", "Associate"), ("과장", "Manager")];
        for (i, p) in people.iter().enumerate() {
            let mut g = vec![all.clone()];
            if (2..4).contains(&i) { g.push(lab.clone()) }
            if i < 2 { g.push(it.clone()) }
            self.person_save(0, &json!({ "pin": (1001 + i).to_string(), "name": l(p.0, p.1), "department": l(p.2, p.3), "title": l(titles[i].0, titles[i].1), "card": (700_100 + i * 37).to_string(), "groups": g, "consent": false }), who)?;
        }
        let area = self.zone_save(0, &json!({ "name": l("본관", "Main building"), "kind": "area", "config": { "in": [door_ids[0]], "rule": "none", "reset": 720, "most": 50 } }), who)?["id"].clone();
        self.zone_save(0, &json!({ "name": l("청정실 앞 전실", "Airlock"), "kind": "interlock", "config": { "doors": [door_ids[1], door_ids[2]] } }), who)?;
        self.zone_save(0, &json!({ "name": l("본관 화재 경보", "Fire alarm, main building"), "kind": "fire", "config": { "doors": [door_ids[0], door_ids[3]], "areas": [area], "inputs": [{ "sn": &sn, "number": 1 }] } }), who)?;
        let guard = self.zone_save(0, &json!({ "name": l("연구동 야간 경비", "Night guard, laboratories"), "kind": "guard", "config": { "doors": [door_ids[1], door_ids[2]], "keys": [&it], "auto": 0, "delay": 0, "inputs": [{ "sn": &sn, "number": 2 }] } }), who)?["id"].clone();
        let spot = |kind: &str, id: &serde_json::Value, x: i64, y: i64| json!({ "kind": kind, "id": id, "x": x, "y": y });
        // Beside its door, on the wall, looking to where one comes from.
        let reader = |door: i64, x: i64, y: i64, turn: i64, model: &str| json!({ "kind": "device", "sn": &sn, "door": door, "x": x, "y": y, "z": 135, "turn": turn, "model": model });
        let d = door_ids.iter().map(|i| json!(i)).collect::<Vec<_>>();
        self.plan_save(0, &json!({ "name": l("1층", "Ground floor"), "spots": [spot("door", &d[0], 300, 634), spot("door", &d[1], 200, 474), spot("door", &d[2], 490, 474), spot("zone", &area, 715, 760), spot("zone", &guard, 345, 230),
            reader(1, 350, 645, 0, "face"), reader(2, 245, 479, 0, "face"), reader(3, 535, 479, 0, "card")] }), who)?;
        self.plan_save(0, &json!({ "name": l("2층", "First floor"), "level": 2, "spots": [spot("door", &d[3], 790, 474), reader(4, 835, 479, 0, "pad")] }), who)?;
        let nine = json!(["09:00", "18:00"]);
        self.shift_save(0, &json!({ "name": l("주간 근무", "Day shift"), "config": { "days": [null, nine, nine, nine, nine, nine, null], "breaks": [["12:00", "13:00"]], "late": 5, "early": 5, "overtime": 30 } }), who)?;
        let (now, first) = (chrono::Local::now(), self.work(|c| Ok(db::number(c, "SELECT min(id) FROM people", ())?))?);
        let at = |h: i64| (now + chrono::Duration::hours(h)).format("%Y-%m-%d %H:%M").to_string();
        self.visitor_save(0, &json!({ "name": l("서지안", "Jean Seo"), "company": l("한빛설비", "Hanbit Facilities"), "purpose": l("냉방기 점검", "Service of the air conditioning"), "host": first, "grp": all, "starts": at(0), "ends": at(3) }), who)?;
        let device = l("가상 단말기", "Virtual terminal");
        self.work(|c| {
            // They have been here as long as their events.
            c.execute("UPDATE people SET since = NULL", ())?;
            // Always the same "chance": the demo looks alike everywhere.
            let mut x: u32 = 7;
            let mut dice = |n: u32| { x = x.wrapping_mul(1_103_515_245).wrapping_add(12_345); (x >> 16) % n };
            for back in (1..=14).rev() {
                let d = chrono::Local::now() - chrono::Duration::days(back);
                if chrono::Datelike::weekday(&d).num_days_from_monday() > 4 { continue }
                // Gathered first: numbers follow the time, as they do in life.
                let mut one_day = vec![];
                for (i, p) in people.iter().enumerate() {
                    for (h, door) in [(8, 0), (12, 0), (14, [2, 2, 1, 1, 3, 3, 0, 3][i]), (18, 0)] {
                        if dice(9) == 0 { continue }
                        let code = match dice(24) { 0 => 23, 1 => 22, _ => 0 };
                        let at = format!("{} {:02}:{:02}:{:02}", d.format("%Y-%m-%d"), h, dice(60), dice(60));
                        one_day.push((at, doors[door], (1001 + i).to_string(), l(p.0, p.1), code, if dice(3) == 0 { "card" } else { "face" }, format!("demo-{back}-{i}-{h}")));
                    }
                }
                one_day.sort();
                for (at, door, pin, name, code, by, idx) in one_day {
                    c.execute("INSERT INTO events (id, at, sn, device, door, pin, name, event, class, method, direction, idx) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,?11)", params![c.next("events")?, at, &sn, device, door, pin, name, code, push::class(code), by, idx])?;
                }
                if dice(5) == 0 { c.execute("INSERT INTO events (id, at, sn, device, door, pin, name, event, class, method, direction, idx) VALUES (?1,?2,?3,?4,?5,'','',28,'alarm','',0,?6)", params![c.next("events")?, format!("{} 22:1{}:00", d.format("%Y-%m-%d"), dice(10)), &sn, device, doors[3], format!("demo-a-{back}")])?; }
            }
            self.note(c, who, "demo", "")
        })
    }
}
