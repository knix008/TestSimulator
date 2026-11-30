// Excel functions added to the CSV grid's formulas: conditional sums, lookups, statistics, text,
// dates, finance and the lazy ones (IFS, SWITCH, CHOOSE, IFNA, ROW, COLUMN).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEvaluator, displayValue, FUNCTION_NAMES } from '../src/domain/formula.js';

const GRID = [
  ['Name', 'Region', 'Sales', 'Date'],
  ['a', 'East', '10', '45000'],
  ['b', 'West', '20', '45031'],
  ['c', 'East', '30', '45062'],
  ['d', 'West', '40', '45100'],
];

/** Each formula in its own row under the grid → what the cell shows. */
function results(formulas) {
  const rows = [...GRID, ...formulas.map((f) => [f])];
  const ev = createEvaluator((r, c) => rows[r]?.[c] ?? '', () => ({ rows: rows.length, cols: 4 }));
  return formulas.map((_, i) => displayValue(ev.value(GRID.length + i, 0)));
}

function check(cases) {
  const formulas = Object.keys(cases);
  const got = results(formulas);
  formulas.forEach((f, i) => assert.equal(got[i], cases[f], f));
}

test('conditional sums and counts with several criteria', () => {
  check({
    '=SUMIFS(C2:C5,B2:B5,"East")': '40',
    '=COUNTIFS(B2:B5,"West",C2:C5,">25")': '1',
    '=AVERAGEIFS(C2:C5,B2:B5,"West")': '30',
    '=MAXIFS(C2:C5,B2:B5,"East")': '30',
    '=MINIFS(C2:C5,B2:B5,"West")': '20',
    '=SUMPRODUCT(C2:C5,C2:C5)': '3000',
    '=SUBTOTAL(9,C2:C5)': '100',
    '=SUMIFS(C2:C5,B2:B3,"East")': '#VALUE!',
  });
});

test('lookups: XLOOKUP, XMATCH, LOOKUP, CHOOSE and the cell position functions', () => {
  check({
    '=XLOOKUP("c",A2:A5,C2:C5)': '30',
    '=XLOOKUP("z",A2:A5,C2:C5,"none")': 'none',
    '=XLOOKUP(25,C2:C5,A2:A5,,-1)': 'b',
    '=XLOOKUP(25,C2:C5,A2:A5,,1)': 'c',
    '=XLOOKUP("East",B2:B5,A2:A5,,0,-1)': 'c',
    '=XMATCH(30,C2:C5)': '3',
    '=LOOKUP(25,C2:C5,A2:A5)': 'b',
    '=CHOOSE(2,"x","y","z")': 'y',
    '=COLUMN(C1)': '3',
    '=ROW(B4)': '4',
    '=IFNA(XLOOKUP("q",A2:A5,C2:C5),"x")': 'x',
  });
  assert.equal(results(['=ROW()'])[0], String(GRID.length + 1));
});

test('logic: IFS, SWITCH, XOR and information functions', () => {
  check({
    '=IFS(C2>15,"big",TRUE,"small")': 'small',
    '=IFS(C2>15,"big")': '#N/A',
    '=SWITCH(B3,"East",1,"West",2,9)': '2',
    '=SWITCH("x","a",1,9)': '9',
    '=XOR(TRUE,FALSE)': 'TRUE',
    '=ISODD(3)': 'TRUE',
    '=ISEVEN(3)': 'FALSE',
    '=ISNA(NA())': 'TRUE',
  });
});

test('math and statistics', () => {
  check({
    '=LARGE(C2:C5,2)': '30', '=SMALL(C2:C5,1)': '10', '=RANK(30,C2:C5)': '2', '=RANK.AVG(10,C2:C5,1)': '1',
    '=PERCENTILE(C2:C5,0.5)': '25', '=QUARTILE(C2:C5,1)': '17.5', '=STDEV.P(C2:C5)': '11.1803398874989',
    '=VAR.S(C2:C5)': '166.666666666667', '=CORREL(C2:C5,C2:C5)': '1', '=MODE(1,2,2,3)': '2',
    '=GCD(12,18)': '6', '=LCM(4,6)': '12', '=FACT(5)': '120', '=COMBIN(5,2)': '10', '=PERMUT(5,2)': '20',
    '=LOG(8,2)': '3', '=LOG10(1000)': '3', '=LN(1)': '0', '=EXP(0)': '1',
    '=CEILING(4.2,0.5)': '4.5', '=FLOOR(4.7,0.5)': '4.5', '=MROUND(7,3)': '6', '=TRUNC(-4.7)': '-4',
    '=EVEN(3)': '4', '=ODD(4)': '5', '=QUOTIENT(7,2)': '3', '=SIGN(-3)': '-1', '=ROUND(DEGREES(PI()),6)': '180',
  });
});

test('text functions', () => {
  check({
    '=TEXTBEFORE("a-b-c","-")': 'a', '=TEXTAFTER("a-b-c","-")': 'b-c', '=TEXTAFTER("a-b-c","-",-1)': 'c',
    '=EXACT("a","A")': 'FALSE', '=REPLACE("abcdef",2,3,"X")': 'aXef', '=CHAR(65)': 'A', '=CODE("A")': '65',
    '=FIXED(1234.567,1)': '1,234.6', '=NUMBERVALUE("1 234.5")': '1234.5', '=CLEAN("a\u0007b")': 'ab',
  });
});

test('dates and times', () => {
  check({
    '=EOMONTH(DATE(2024,1,15),1)=DATE(2024,2,29)': 'TRUE',
    '=EDATE(DATE(2024,1,31),1)=DATE(2024,2,29)': 'TRUE',
    '=DATEDIF(DATE(2020,5,10),DATE(2024,3,1),"Y")': '3',
    '=DATEDIF(DATE(2020,5,10),DATE(2024,3,1),"M")': '45',
    '=WEEKDAY(DATE(2024,11,30))': '7',
    '=WEEKDAY(DATE(2024,11,30),2)': '6',
    '=NETWORKDAYS(DATE(2024,11,25),DATE(2024,11,30))': '5',
    '=WORKDAY(DATE(2024,11,29),1)=DATE(2024,12,2)': 'TRUE',
    '=HOUR(TIME(13,45,10))': '13', '=MINUTE(0.5+TIME(0,7,0))': '7', '=SECOND(TIME(1,2,3))': '3',
    '=DAYS(D3,D2)': '31', '=DATEVALUE("2024-03-01")=DATE(2024,3,1)': 'TRUE', '=ISOWEEKNUM(DATE(2024,12,30))': '1',
  });
});

test('finance: PMT, FV, PV, NPER, RATE, NPV, IRR', () => {
  check({
    '=ROUND(PMT(0.05/12,360,200000),2)': '-1073.64',
    '=ROUND(FV(0.05/12,120,-100),2)': '15528.23',
    '=ROUND(PV(0.05/12,360,-1073.64),0)': '199999',
    '=ROUND(NPER(0.01,-100,1000),4)': '10.5886',
    '=ROUND(RATE(360,-1073.64324602428,200000)*12,6)': '0.05',
    '=ROUND(NPV(0.1,-100,60,60),4)': '3.7566',
    '=ROUND(IRR(C2:C5),4)': '#NUM!',
  });
  const rows = [['-100'], ['60'], ['60'], ['=ROUND(IRR(A1:A3),4)']];
  const ev = createEvaluator((r, c) => rows[r]?.[c] ?? '', () => ({ rows: 4, cols: 1 }));
  assert.equal(displayValue(ev.value(3, 0)), '0.1307');
});

test('the function list offers the new names', () => {
  for (const name of ['SUMIFS', 'COUNTIFS', 'XLOOKUP', 'IFS', 'SWITCH', 'TEXTBEFORE', 'EOMONTH', 'NETWORKDAYS', 'PMT', 'IRR', 'STDEV.S']) {
    assert.ok(FUNCTION_NAMES.includes(name), name);
  }
  assert.ok(FUNCTION_NAMES.length >= 170);
});
