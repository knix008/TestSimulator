//! Wiegand card formats: the bits a reader sends and the number that is on the person's record.
//! A number is everything between the parity bits: with 26 bits that is facility × 65536 + number,
//! the way terminals show it.

/// (bits, first parity covers, last parity covers): the 26-bit format, its longer kin of 34 bits,
/// and the open 37-bit format with one number of 35 bits.
const FORMATS: [(usize, usize, usize); 3] = [(26, 13, 13), (34, 17, 17), (37, 19, 19)];

fn odd(bits: &[bool]) -> bool { bits.iter().filter(|b| **b).count() % 2 == 1 }

/// The first bit makes its half even, the last one makes its half odd.
pub fn encode(size: usize, number: u64) -> Option<Vec<bool>> {
    let (_, first, last) = *FORMATS.iter().find(|f| f.0 == size)?;
    let inner = size - 2;
    if number >> inner != 0 { return None }
    let mut b = vec![false];
    b.extend((0..inner).rev().map(|i| number >> i & 1 == 1));
    b.push(false);
    b[0] = odd(&b[1..first]);
    b[size - 1] = !odd(&b[size - last..size - 1]);
    Some(b)
}
/// The number; none when the parity or the length is wrong: better no card than another person's.
pub fn decode(b: &[bool]) -> Option<u64> {
    let (size, first, last) = *FORMATS.iter().find(|f| f.0 == b.len())?;
    if odd(&b[..first]) || !odd(&b[size - last..]) { return None }
    Some(b[1..size - 1].iter().fold(0, |n, x| n << 1 | u64::from(*x)))
}
/// The shortest format a number fits into.
pub fn fitting(number: u64) -> Option<Vec<bool>> { FORMATS.iter().find_map(|f| encode(f.0, number)) }

pub fn pack(b: &[bool]) -> Vec<u8> { b.chunks(8).map(|c| c.iter().enumerate().fold(0, |n, (i, x)| n | u8::from(*x) << (7 - i))).collect() }
pub fn unpack(bytes: &[u8], count: usize) -> Option<Vec<bool>> { (bytes.len() * 8 >= count).then(|| (0..count).map(|i| bytes[i / 8] >> (7 - i % 8) & 1 == 1).collect()) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_known_card() {
        // Facility 1, number 1: the even half holds one bit, the odd half one bit.
        let b = encode(26, 1 << 16 | 1).unwrap();
        assert_eq!(b.iter().map(|x| if *x { '1' } else { '0' }).collect::<String>(), "10000000100000000000000010");
        assert_eq!(decode(&b), Some(65_537));
    }
    #[test]
    fn every_format_both_ways_and_one_wrong_bit() {
        for (size, n) in [(26, 0xff_ffff), (26, 700_100), (34, 0xffff_ffff), (34, 3_000_000_000), (37, (1 << 35) - 1), (37, 12_345_678_901)] {
            let mut b = encode(size, n).unwrap();
            assert_eq!(decode(&b), Some(n), "{size} {n}");
            assert_eq!(unpack(&pack(&b), size).unwrap(), b);
            for i in 0..size { b[i] = !b[i]; assert_eq!(decode(&b), None, "{size}: bit {i}"); b[i] = !b[i]; }
        }
        assert_eq!((encode(26, 1 << 24), decode(&[true; 30])), (None, None));
        assert_eq!(fitting(1 << 24).unwrap().len(), 34);
    }
}
