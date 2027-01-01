//! Several people edit the same document at once; whatever order their changes arrive in, everyone
//! ends with the same text.

use collab::rga::{Id, Op, Rga};
use collab::wdoc::{Attrs, LocalBlock, WOp, WordDoc};

/// A small deterministic random generator (the tests repeat exactly).
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        if n == 0 { 0 } else { (self.next() % n as u64) as usize }
    }
}

fn shuffle<T>(rng: &mut Rng, items: &mut [T]) {
    for i in (1..items.len()).rev() {
        items.swap(i, rng.below(i + 1));
    }
}

fn text_attrs(tag: &str) -> Attrs {
    Attrs { kind: "text".into(), open: format!("<{tag}>"), close: format!("</{tag}>"), html: String::new() }
}

fn block(bid: Option<String>, text: &str) -> LocalBlock {
    LocalBlock { bid, attrs: text_attrs("p"), atoms: text.chars().map(|c| c.to_string()).collect() }
}

/// The page's view of a document: its blocks with ids and text.
fn page(doc: &WordDoc) -> Vec<(String, String)> {
    doc.visible().into_iter().map(|(id, _, atoms, _)| (id.to_string(), atoms.concat())).collect()
}

/// One random edit a person makes on their own copy: type, delete, split or join paragraphs, restyle.
fn random_edit(rng: &mut Rng, doc: &mut WordDoc, site: u32) -> Vec<WOp> {
    let mut blocks: Vec<LocalBlock> = page(doc).into_iter().map(|(bid, text)| block(Some(bid), &text)).collect();
    if blocks.is_empty() {
        blocks.push(block(None, ""));
    }
    let i = rng.below(blocks.len());
    match rng.below(6) {
        0 | 1 => {
            // type a few letters somewhere
            let chars: Vec<String> = blocks[i].atoms.clone();
            let at = rng.below(chars.len() + 1);
            let letter = char::from(b'a' + (site as u8 % 26));
            let mut next = chars[..at].to_vec();
            for k in 0..=rng.below(3) {
                next.push(format!("{letter}{k}"));
            }
            next.extend_from_slice(&chars[at..]);
            blocks[i].atoms = next;
        }
        2 => {
            // delete a run
            let n = blocks[i].atoms.len();
            if n > 0 {
                let at = rng.below(n);
                let len = 1 + rng.below((n - at).min(4));
                blocks[i].atoms.drain(at..at + len);
            }
        }
        3 => {
            // Enter: split a paragraph (the browser copies the attributes, the id too)
            let at = rng.below(blocks[i].atoms.len() + 1);
            let tail = blocks[i].atoms.split_off(at);
            let copy = LocalBlock { bid: blocks[i].bid.clone(), attrs: blocks[i].attrs.clone(), atoms: tail };
            blocks.insert(i + 1, copy);
        }
        4 => {
            // Backspace at the start: join with the paragraph before
            if i > 0 {
                let removed = blocks.remove(i);
                blocks[i - 1].atoms.extend(removed.atoms);
            }
        }
        _ => {
            // make it a heading or a paragraph again
            blocks[i].attrs = if blocks[i].attrs.open == "<p>" { text_attrs("h2") } else { text_attrs("p") };
        }
    }
    doc.local(&blocks).0
}

#[test]
fn rga_converges_whatever_the_order() {
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    for round in 0..50 {
        // Three people each insert and delete; everyone receives every op, in a different order.
        let mut ops: Vec<Op<char>> = Vec::new();
        let mut lists: Vec<Rga<char>> = (0..3).map(|_| Rga::new()).collect();
        let mut clocks = [0u64; 3];
        for step in 0..30 {
            let site = rng.below(3);
            let list = &mut lists[site];
            let visible = list.visible_ids();
            let op = if visible.is_empty() || rng.below(4) > 0 {
                clocks[site] = clocks[site].max(list.max_counter()) + 1;
                let at = rng.below(visible.len() + 1);
                Op::Insert { id: Id::new(clocks[site], site as u32 + 1), after: list.visible_before(at), value: char::from(b'a' + (step % 26) as u8) }
            } else {
                Op::Delete { id: visible[rng.below(visible.len())] }
            };
            list.apply(op.clone());
            ops.push(op);
            // Sometimes a person catches up with everything so far.
            if rng.below(3) == 0 {
                let other = rng.below(3);
                for op in &ops {
                    lists[other].apply(op.clone());
                }
            }
        }
        let mut texts = Vec::new();
        for _ in 0..4 {
            let mut shuffled = ops.clone();
            shuffle(&mut rng, &mut shuffled);
            let mut list = Rga::new();
            for op in shuffled {
                list.apply(op);
            }
            texts.push(list.visible_values().into_iter().collect::<String>());
        }
        assert!(texts.windows(2).all(|w| w[0] == w[1]), "round {round}: {texts:?}");
    }
}

#[test]
fn concurrent_word_edits_converge_through_the_server_order() {
    let mut rng = Rng(0x2545_f491_4f6c_dd1d);
    for round in 0..40 {
        let start = WordDoc::from_blocks(1, &[block(None, "The quick brown fox"), block(None, "jumps over"), block(None, "the lazy dog")]);
        let state = start.state();
        let mut people: Vec<WordDoc> = (1..=3).map(|site| WordDoc::from_state(&state, site).unwrap()).collect();
        // The server's order: each person's ops arrive as a batch; others apply them when "the network" delivers.
        let mut log: Vec<Vec<WOp>> = Vec::new();
        let mut delivered = [0usize; 3];
        for _ in 0..25 {
            let who = rng.below(3);
            let ops = random_edit(&mut rng, &mut people[who], who as u32 + 1);
            if !ops.is_empty() {
                log.push(ops);
                // The sender has applied its own; mark it delivered only when it is next in line for them.
            }
            // Someone receives what the server has sent so far (not their own ops twice: apply is idempotent).
            let reader = rng.below(3);
            for batch in &log[delivered[reader]..] {
                for op in batch {
                    people[reader].apply(op.clone());
                }
            }
            delivered[reader] = log.len();
        }
        for (who, person) in people.iter_mut().enumerate() {
            for batch in &log[delivered[who]..] {
                for op in batch {
                    person.apply(op.clone());
                }
            }
        }
        let pages: Vec<Vec<(String, String)>> = people.iter().map(page).collect();
        assert_eq!(pages[0], pages[1], "round {round}");
        assert_eq!(pages[1], pages[2], "round {round}");
        // And one who joins late from the first person's state sees the same.
        let late = WordDoc::from_state(&people[0].state(), 9).unwrap();
        assert_eq!(page(&late), pages[0], "round {round}: the late joiner");
    }
}

#[test]
fn two_people_typing_in_one_paragraph_keep_both() {
    let start = WordDoc::from_blocks(1, &[block(None, "Hello world")]);
    let state = start.state();
    let mut a = WordDoc::from_state(&state, 1).unwrap();
    let mut b = WordDoc::from_state(&state, 2).unwrap();
    let bid = page(&a)[0].0.clone();
    let ops_a = a.local(&[block(Some(bid.clone()), "Hello, world")]).0;
    let ops_b = b.local(&[block(Some(bid.clone()), "Hello world!")]).0;
    for op in &ops_b {
        a.apply(op.clone());
    }
    for op in &ops_a {
        b.apply(op.clone());
    }
    assert_eq!(page(&a), page(&b));
    assert_eq!(page(&a)[0].1, "Hello, world!");
}

#[test]
fn the_larger_change_wins_a_paragraphs_style() {
    let start = WordDoc::from_blocks(1, &[block(None, "Title")]);
    let state = start.state();
    let mut a = WordDoc::from_state(&state, 1).unwrap();
    let mut b = WordDoc::from_state(&state, 2).unwrap();
    let bid = page(&a)[0].0.clone();
    let mut h1 = block(Some(bid.clone()), "Title");
    h1.attrs = text_attrs("h1");
    let mut h2 = block(Some(bid), "Title");
    h2.attrs = text_attrs("h2");
    let ops_a = a.local(&[h1]).0;
    let ops_b = b.local(&[h2]).0;
    for op in ops_b {
        a.apply(op);
    }
    for op in ops_a {
        b.apply(op);
    }
    let tag = |doc: &WordDoc| doc.visible()[0].1.open.clone();
    assert_eq!(tag(&a), tag(&b));
}
