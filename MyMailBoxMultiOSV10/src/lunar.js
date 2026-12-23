// The Korean lunar calendar and the 24 solar terms, for the days the calendar shows. The tables were
// computed from the times of the new moons and of the sun's longitudes (Korean time) and agree with the
// almanac of the Korea Astronomy and Space Science Institute for every day from 1970 to 2050.
import { L } from './i18n.js';

const DAY = 86400000;
const FIRST = 1970;
const START = Date.UTC(1970, 1, 6); // the first day of the lunar year 1970
// A lunar year: bits 0–12 say which of its months have 30 days (else 29), the rest is its leap month (0: none).
const YEARS = ('b59 b752 752 725 964b a4b 112ab 2ad 56b cb69 da9 d92 9b25 d25 15a4d a56 2b6 d5ad 6d4 da9 bd92 e92 d26 6a56 a57 ' +
  '112b6 b5a 6d4 aec9 749 693 9527 52b a5b 555a 36a fb55 ba4 b49 ba93 a95 52d 6a5d aad 135aa 5d2 da5 bd4a d4a a95 ' +
  '952d 556 ab5 55aa 6d2 cea5 ea5 e4a ac96 c9b 55a 6ad5 b69 17752 752 b25 d64b a4b 4ab a55b 56d b69 5b52 d92 fd25 ' +
  'd25 a4d b4ad 2b6 5b5 6da9 ea9 11d92 e92 d26 ca56 a57 4d6 86b5 6d5 ec9 6e92 693 f52b 52b a5b b55a 56a b55 9749 ' +
  'b49 11a93 a95 52d caad ab5 5aa 8ba5 da5 d4a 7a95 c95 f52e 556 ab5 b5b2 6d2 ea5 9e4a 64a 10c97 cab 55a cad5 b69 ' +
  '752 96a5 b25 64b 7497 4ab').split(' ').map((x) => parseInt(x, 16));
// The day of the month of each term, two to a month from January on: this much later than in BASE.
const BASE = [4, 19, 3, 18, 4, 19, 4, 19, 4, 20, 4, 20, 6, 22, 6, 22, 6, 22, 7, 22, 6, 21, 6, 21];
const TERMS = ('211122112122112121222211 221122122222212222222221 222111111111111111111111 111122112121112121111111 ' +
  '211122112122112121222211 221122122222212222222221 222111111111111111111111 111122112121112121111111 ' +
  '211122112122112121222211 221122122222212222222221 222111111111111111111111 111122111121111121111111 ' +
  '211122112122112121222211 221122122222212221222221 222111011111111111111111 111122111121111121111111 ' +
  '211122112122112121122111 211122112122212221222221 221111011111101111111111 111112111121111121111111 ' +
  '111122112122112121122111 211122112122112221222211 221111011111101111111110 111111111121111121111111 ' +
  '111122112121112121122111 211122112122112121222211 221111011111101111111110 111011111121111111111111 ' +
  '111122112121112121112111 211122112122112121222211 221111011111101111111110 111011111111111111111111 ' +
  '111122112121112121111111 211122112122112121222211 221111011111101111111110 111011111111111111111111 ' +
  '111122112121112121111111 211122112122112121222211 221111011111101111111110 111011111111111111111111 ' +
  '111122111121111121111111 211122112122112121222211 221111011111101110111110 111011111111111111111111 ' +
  '111122111121111121111111 211122112122112121122211 221111011011101110111110 111011011111111111111111 ' +
  '111122111121111121111111 211122112122112121122111 211111001011101110111110 110011011111101111111111 ' +
  '111112111121111121111111 211122112121112121122111 211111001011001010111110 110011011111101111111111 ' +
  '111111111121111111111111 111122112121112121122111 211111001011001010111100 110011011111101111111110 ' +
  '111011111111111111111111 111122112121112121112111 211111001011001010111100 110011011111101111111110 ' +
  '111011111111111111111111 111122112121112121111111 211111001011001010111100 110011011111101111111110 ' +
  '111011111111111111111111 111122112121112121111111 211111001011001010111100 110011011111101111111110 ' +
  '111011111111111111111111 111122111121111121111111 211111001011001010111100 110011011011101110111110 ' +
  '111011011111111111111111 111122111121111121111111 211111001011001010011100 110011011011101110111110 ' +
  '111011011111101111111111 111122111121111121111111 211111001011001010011000 100011001011001110111110 ' +
  '111011011111101111111111 111112111121111121111111 211111001010001010011000 100011001011001010111110 ' +
  '110011011111101111111111 111111111121111111111111 111111001010001010011000 100011001011001010111100 ' +
  '110011011111101111111110 111111111111111111111111 111111001010001010001000 100011001011001010111100 ' +
  '110011011111101111111110 111011111111111111111111 111111001010001010000000 100011001011001010111100 ' +
  '110011011111101111111110 111011111111111111111111 111111000010000010000000 100011001011001010111100 ' +
  '110011011111101111111110 111011111111111111111111 111111000010000010000000 100011001011001010111100 ' +
  '110011011011101110111110 111011011111101111111111 111111000010000010000000 100011001011001010011100 ' +
  '110011001011001110111110 111011011111101111111111 111111000010000010000000 100011001010001010011000 ' +
  '110011001011001010111110 111011011111101111111111 111101000010000000000000 100011001010001010011000 ' +
  '100011001011001010111110 110011011111101111111111 111100000000000000000000 000011001010001010011000 ' +
  '100011001011001010111110 110011011111101111111110 111100000000000000000000 000011001010001010001000 ' +
  '100011001011001010111100 110011011111101111111110 111011111111111111111111 111122112121111121111111').split(' ');

const TERM_NAMES = () => [L('소한', 'Minor Cold'), L('대한', 'Major Cold'), L('입춘', 'Start of Spring'), L('우수', 'Rain Water'), L('경칩', 'Awakening of Insects'), L('춘분', 'Spring Equinox'), L('청명', 'Clear and Bright'), L('곡우', 'Grain Rain'), L('입하', 'Start of Summer'), L('소만', 'Grain Buds'), L('망종', 'Grain in Ear'), L('하지', 'Summer Solstice'), L('소서', 'Minor Heat'), L('대서', 'Major Heat'), L('입추', 'Start of Autumn'), L('처서', 'End of Heat'), L('백로', 'White Dew'), L('추분', 'Autumn Equinox'), L('한로', 'Cold Dew'), L('상강', 'Frost Descent'), L('입동', 'Start of Winter'), L('소설', 'Minor Snow'), L('대설', 'Major Snow'), L('동지', 'Winter Solstice')];
const FEASTS = () => ({ '1.1': L('설날', 'Lunar New Year'), '1.15': L('대보름', 'First Full Moon'), '3.3': L('삼짇날', 'Samjinnal'), '4.8': L('부처님 오신 날', 'Buddha’s Birthday'), '5.5': L('단오', 'Dano'), '6.15': L('유두', 'Yudu'), '7.7': L('칠석', 'Chilseok'), '7.15': L('백중', 'Baekjung'), '8.15': L('추석', 'Chuseok'), '9.9': L('중양절', 'Double Ninth') });

const starts = []; // of each lunar year, in days since 1970-01-01 (UTC)
const monthsOf = (code) => (code >> 13 ? 13 : 12);
const lengthOf = (code, i) => 29 + ((code >> i) & 1);
{
  let at = START / DAY;
  for (const code of YEARS) { starts.push(at); for (let i = 0; i < monthsOf(code); i += 1) at += lengthOf(code, i); }
  starts.push(at);
}
const number = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;

/** The lunar date: { year, month 1–12, day, leap, last (day of its month) }; null outside the table (1970–2100). */
export function lunarOf(date) {
  const n = number(date);
  if (n < starts[0] || n >= starts[YEARS.length]) return null;
  let y = Math.min(YEARS.length - 1, date.getFullYear() - FIRST);
  if (n < starts[y]) y -= 1;
  const code = YEARS[y];
  const leap = code >> 13;
  let left = n - starts[y];
  let i = 0;
  while (left >= lengthOf(code, i)) { left -= lengthOf(code, i); i += 1; }
  // With a leap month 4 the months are 1 2 3 4 4* 5 …
  return { year: FIRST + y, month: leap && i >= leap ? i : i + 1, day: left + 1, leap: leap > 0 && i === leap, last: left + 1 === lengthOf(code, i) };
}

/** The day (since 1970) of term `i` (0: 소한 … 23: 동지) in a year; null outside the table. */
const termDay = (year, i) => (TERMS[year - FIRST] ? Date.UTC(year, i >> 1, BASE[i] + Number(TERMS[year - FIRST][i])) / DAY : null);

/** The number of the solar term that begins on this day, or -1. */
export function termOf(date) {
  const n = number(date);
  for (const i of [date.getMonth() * 2, date.getMonth() * 2 + 1]) if (termDay(date.getFullYear(), i) === n) return i;
  return -1;
}

/** The first day from `from` on whose heavenly stem is 경 (every tenth day). */
const nextGyeong = (from) => from + ((6 - ((from + 2440588 + 9) % 10)) + 10) % 10;

function feastOf(date, lunar) {
  const year = date.getFullYear();
  const n = number(date);
  if (lunar && !lunar.leap) {
    if (lunar.month === 12 && lunar.last) return L('섣달그믐', 'Lunar New Year’s Eve');
    const name = FEASTS()[`${lunar.month}.${lunar.day}`];
    if (name) return name;
  }
  const month = date.getMonth();
  if (month === 3) { const solstice = termDay(year - 1, 23); if (solstice !== null && n === solstice + 105) return L('한식', 'Hansik'); }
  if (month === 6 || month === 7) {
    const summer = termDay(year, 11); const autumn = termDay(year, 14);
    if (summer === null) return '';
    const third = nextGyeong(summer) + 20;
    if (n === third) return L('초복', 'Chobok');
    if (n === third + 10) return L('중복', 'Jungbok');
    if (n === nextGyeong(autumn)) return L('말복', 'Malbok');
  }
  return '';
}

/** What is said beside a day, by the settings: { lunar: '11.15', full: '음력 11월 15일', names: [{ name, kind }] }. */
export function dayNotes(date, { showLunar, showTerms, showFeasts }) {
  const lunar = showLunar || showFeasts ? lunarOf(date) : null;
  const names = [];
  const feast = showFeasts ? feastOf(date, lunar) : '';
  if (feast) names.push({ name: feast, kind: 'feast' });
  const term = showTerms ? termOf(date) : -1;
  if (term >= 0) names.push({ name: TERM_NAMES()[term], kind: 'term' });
  const show = showLunar && lunar;
  return {
    names,
    lunar: show ? `${lunar.leap ? L('윤', 'leap ') : ''}${lunar.month}.${lunar.day}` : '',
    full: show ? L(`음력 ${lunar.year}년 ${lunar.leap ? '윤' : ''}${lunar.month}월 ${lunar.day}일`, `Lunar date: ${lunar.leap ? 'leap ' : ''}month ${lunar.month}, day ${lunar.day} (${lunar.year})`) : '',
  };
}
