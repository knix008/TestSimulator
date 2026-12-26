//! Something to look at: invented people, groups, a virtual terminal and two weeks of events.
use crate::{db, fail, params, push, Fail, Station};
use serde_json::json;

impl Station {
    pub(crate) fn demo(&self, who: &str, ko: bool) -> Result<(), Fail> {
        if self.work(|c| Ok(db::number(c, "SELECT count(*) FROM people", ())?))? > 0 { return fail(409, "not-empty") }
        let l = |k: &'static str, e: &'static str| if ko { k } else { e };
        let sn = format!("VIRTUAL-{}", crate::secret::token()[..8].to_uppercase());
        self.add_virtual(&sn, l("가상 단말기", "Virtual terminal"), 4, who)?;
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
        let people = [("김하늘", "Hana Kim", "개발팀", "Development"), ("이도윤", "Leo Lee", "개발팀", "Development"), ("박서연", "Sue Park", "연구소", "Research"), ("최지호", "Jay Choi", "연구소", "Research"), ("정민서", "Mina Jung", "인사팀", "People"), ("한유진", "Eugene Han", "영업팀", "Sales"), ("오시우", "Theo Oh", "영업팀", "Sales"), ("윤채원", "Chae Yoon", "총무팀", "Office")];
        for (i, p) in people.iter().enumerate() {
            let mut g = vec![all.clone()];
            if (2..4).contains(&i) { g.push(lab.clone()) }
            if i < 2 { g.push(it.clone()) }
            self.person_save(0, &json!({ "pin": (1001 + i).to_string(), "name": l(p.0, p.1), "department": l(p.2, p.3), "card": (700_100 + i * 37).to_string(), "groups": g, "consent": false }), who)?;
        }
        let device = l("가상 단말기", "Virtual terminal");
        self.work(|c| {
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
