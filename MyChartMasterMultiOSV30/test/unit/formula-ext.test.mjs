// The last part of the function library (src/domain/data/formula-ext.js), checked against published example values.
// Together with formula.test / formula-more.test this covers every function of the reference list below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, FUNCTION_NAMES, recalc, setExternal, setWorkbook, setWorkbookInfo, withNames, formatValue, isImageValue } from '../../src/domain/data/formula.js';
import { imageOf } from '../../src/domain/data/formula-ext.js';
import { pivotTable } from '../../src/domain/data/sheet-excel.js';

const run = (formula, cells = [[]], array = false, extra = {}) => evaluate(formula, { get: (r, c) => cells[r]?.[c] ?? null, bounds: () => ({ rows: cells.length, cols: Math.max(0, ...cells.map((r) => r.length)) }), array, at: { r: 50, c: 50 }, ...extra });
const calc = (formula, cells) => run(formula, cells);
const arr = (formula, cells) => { const v = run(formula, cells, true); return v && v.range ? v.values : [[v]]; };
const near = (actual, expected, tol = 1e-6) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)), `${actual} ≠ ${expected}`);
const errorOf = (v) => v?.error ?? null;
/** A complex result near re + im·i (the last printed digit may differ). */
const cnear = (formula, re, im) => { const body = formula.slice(1); near(calc(`=IMREAL(${body})`), re, 1e-12); near(calc(`=IMAGINARY(${body})`), im, 1e-12); };

// Every worksheet function of the reference list (521 names).
const REFERENCE = `ABS ACCRINT ACCRINTM ACOS ACOSH ACOT ACOTH ADDRESS AGGREGATE AMORDEGRC AMORLINC AND ARABIC AREAS ARRAYTOTEXT ASC ASIN ASINH ATAN ATAN2 ATANH AVEDEV AVERAGE AVERAGEA AVERAGEIF AVERAGEIFS
BAHTTEXT BASE BESSELI BESSELJ BESSELK BESSELY BETADIST BETA.DIST BETAINV BETA.INV BIN2DEC BIN2HEX BIN2OCT BINOMDIST BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW
CALL CEILING CEILING.MATH CEILING.PRECISE CELL CHAR CHIDIST CHIINV CHITEST CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSE CHOOSECOLS CHOOSEROWS CLEAN CODE COLUMN COLUMNS COMBIN COMBINA COMPLEX CONCAT CONCATENATE CONFIDENCE CONFIDENCE.NORM CONFIDENCE.T CONVERT CORREL COS COSH COT COTH COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD COVAR COVARIANCE.P COVARIANCE.S CRITBINOM CSC CSCH CUBEKPIMEMBER CUBEMEMBER CUBEMEMBERPROPERTY CUBERANKEDMEMBER CUBESET CUBESETCOUNT CUBEVALUE CUMIPMT CUMPRINC
DATE DATEDIF DATEVALUE DAVERAGE DAY DAYS DAYS360 DB DBCS DCOUNT DCOUNTA DDB DEC2BIN DEC2HEX DEC2OCT DECIMAL DEGREES DELTA DETECTLANGUAGE DEVSQ DGET DISC DMAX DMIN DOLLAR DOLLARDE DOLLARFR DPRODUCT DROP DSTDEV DSTDEVP DSUM DURATION DVAR DVARP
EDATE EFFECT ENCODEURL EOMONTH ERF ERF.PRECISE ERFC ERFC.PRECISE ERROR.TYPE EUROCONVERT EVEN EXACT EXP EXPAND EXPON.DIST EXPONDIST
FACT FACTDOUBLE FALSE F.DIST FDIST F.DIST.RT FILTER FILTERXML FIND FINDB F.INV FINV F.INV.RT FISHER FISHERINV FIXED FLOOR FLOOR.MATH FLOOR.PRECISE FORECAST FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT FREQUENCY F.TEST FTEST FV FVSCHEDULE
GAMMA GAMMA.DIST GAMMADIST GAMMA.INV GAMMAINV GAMMALN GAMMALN.PRECISE GAUSS GCD GEOMEAN GESTEP GETPIVOTDATA GROUPBY GROWTH
HARMEAN HEX2BIN HEX2DEC HEX2OCT HLOOKUP HOUR HSTACK HYPERLINK HYPGEOM.DIST HYPGEOMDIST
IF IFERROR IFNA IFS IMABS IMAGE IMAGINARY IMARGUMENT IMCONJUGATE IMCOS IMCOSH IMCOT IMCSC IMCSCH IMDIV IMEXP IMLN IMLOG10 IMLOG2 IMPOWER IMPRODUCT IMREAL IMSEC IMSECH IMSIN IMSINH IMSQRT IMSUB IMSUM IMTAN INDEX INDIRECT INFO INT INTERCEPT INTRATE IPMT IRR ISBLANK ISERR ISERROR ISEVEN ISFORMULA ISLOGICAL ISNA ISNONTEXT ISNUMBER ISODD ISOMITTED ISOWEEKNUM ISO.CEILING ISPMT ISREF ISTEXT
JIS KURT LAMBDA LARGE LCM LEFT LEFTB LEN LENB LET LINEST LN LOG LOG10 LOGEST LOGINV LOGNORM.DIST LOGNORMDIST LOGNORM.INV LOOKUP LOWER
MAKEARRAY MAP MATCH MAX MAXA MAXIFS MDETERM MDURATION MEDIAN MID MIDB MIN MINA MINIFS MINUTE MINVERSE MIRR MMULT MOD MODE MODE.MULT MODE.SNGL MONTH MROUND MULTINOMIAL MUNIT
N NA NEGBINOM.DIST NEGBINOMDIST NETWORKDAYS NETWORKDAYS.INTL NOMINAL NORM.DIST NORMDIST NORMINV NORM.INV NORM.S.DIST NORMSDIST NORM.S.INV NORMSINV NOT NOW NPER NPV NUMBERVALUE
OCT2BIN OCT2DEC OCT2HEX ODD ODDFPRICE ODDFYIELD ODDLPRICE ODDLYIELD OFFSET OR
PDURATION PEARSON PERCENTILE.EXC PERCENTILE.INC PERCENTILE PERCENTOF PERCENTRANK.EXC PERCENTRANK.INC PERCENTRANK PERMUT PERMUTATIONA PHI PHONETIC PI PIVOTBY PMT POISSON.DIST POISSON POWER PPMT PRICE PRICEDISC PRICEMAT PROB PRODUCT PROPER PV
QUARTILE QUARTILE.EXC QUARTILE.INC QUOTIENT
RADIANS RAND RANDARRAY RANDBETWEEN RANK.AVG RANK.EQ RANK RATE RECEIVED REDUCE REGEXEXTRACT REGEXREPLACE REGEXTEST REGISTER.ID REPLACE REPLACEB REPT RIGHT RIGHTB ROMAN ROUND ROUNDDOWN ROUNDUP ROW ROWS RRI RSQ RTD
SCAN SEARCH SEARCHB SEC SECH SECOND SEQUENCE SERIESSUM SHEET SHEETS SIGN SIN SINH SKEW SKEW.P SLN SLOPE SMALL SORT SORTBY SQRT SQRTPI STANDARDIZE STOCKHISTORY STDEV STDEV.P STDEV.S STDEVA STDEVP STDEVPA STEYX SUBSTITUTE SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT SUMSQ SUMX2MY2 SUMX2PY2 SUMXMY2 SWITCH SYD
T TAKE TAN TANH TBILLEQ TBILLPRICE TBILLYIELD T.DIST T.DIST.2T T.DIST.RT TDIST TEXT TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TIME TIMEVALUE T.INV T.INV.2T TINV TOCOL TODAY TOROW TRANSLATE TRANSPOSE TREND TRIM TRIMMEAN TRIMRANGE TRUE TRUNC T.TEST TTEST TYPE
UNICHAR UNICODE UNIQUE UPPER VALUE VALUETOTEXT VAR VAR.P VAR.S VARA VARP VARPA VDB VLOOKUP VSTACK WEBSERVICE WEEKDAY WEEKNUM WEIBULL WEIBULL.DIST WORKDAY WORKDAY.INTL WRAPCOLS WRAPROWS XIRR XLOOKUP XMATCH XNPV XOR YEAR YEARFRAC YIELD YIELDDISC YIELDMAT Z.TEST ZTEST`.split(/\s+/);

test('every function of the reference list is there', () => {
  const have = new Set([...FUNCTION_NAMES, 'TRUE', 'FALSE']);
  assert.equal(REFERENCE.length, 521);
  assert.deepEqual(REFERENCE.filter((n) => !have.has(n)), []);
});

test('day counts, coupons and YEARFRAC bases', () => {
  near(calc('=YEARFRAC("2012-01-01","2012-07-30")'), 0.58055556);
  near(calc('=YEARFRAC("2012-01-01","2012-07-30",1)'), 0.57650273);
  near(calc('=YEARFRAC("2012-01-01","2012-07-30",3)'), 0.57808219);
  assert.equal(calc('=COUPDAYBS("2011-01-25","2011-11-15",2,1)'), 71);
  assert.equal(calc('=COUPDAYS("2011-01-25","2011-11-15",2,1)'), 181);
  assert.equal(calc('=COUPDAYSNC("2011-01-25","2011-11-15",2,1)'), 110);
  assert.equal(calc('=COUPNCD("2011-01-25","2011-11-15",2,1)'), 40678);
  assert.equal(calc('=COUPPCD("2011-01-25","2011-11-15",2,1)'), 40497);
  assert.equal(calc('=COUPNUM("2007-01-25","2008-11-15",2,1)'), 4);
  assert.equal(errorOf(calc('=COUPNUM("2008-11-15","2007-01-25",2,1)')), '#NUM!');
  assert.equal(errorOf(calc('=COUPNUM("2007-01-25","2008-11-15",3,1)')), '#NUM!');
});

test('bond prices, yields and durations', () => {
  near(calc('=PRICE("2008-02-15","2017-11-15",0.0575,0.065,100,2,0)'), 94.63436162);
  near(calc('=YIELD("2008-02-15","2016-11-15",0.0575,95.04287,100,2,0)'), 0.065, 1e-6);
  near(calc('=DURATION("2018-07-01","2048-01-01",0.08,0.09,2,1)'), 10.9191453);
  near(calc('=MDURATION("2008-01-01","2016-01-01",0.08,0.09,2,1)'), 5.73567);
  near(calc('=ACCRINT("2008-03-01","2008-08-31","2008-05-01",0.1,1000,2,0)'), 16.6666667);
  near(calc('=ACCRINTM("2008-04-01","2008-06-15",0.1,1000,3)'), 20.54794521);
  near(calc('=DISC("2018-01-25","2018-06-15",97.975,100,1)'), 0.052420213);
  near(calc('=INTRATE("2008-02-15","2008-05-15",1000000,1014420,2)'), 0.05768);
  near(calc('=RECEIVED("2008-02-15","2008-05-15",1000000,0.0575,2)'), 1014584.654);
  near(calc('=PRICEDISC("2008-02-16","2008-03-01",0.0525,100,2)'), 99.79583333);
  near(calc('=YIELDDISC("2008-02-16","2008-03-01",99.795,100,2)'), 0.052822572);
  near(calc('=PRICEMAT("2008-02-15","2008-04-13","2007-11-11",0.061,0.061,0)'), 99.98449888);
  near(calc('=YIELDMAT("2008-03-15","2008-11-03","2007-11-08",0.0625,100.0123,0)'), 0.060954334);
  near(calc('=TBILLPRICE("2008-03-31","2008-06-01",0.09)'), 98.45);
  near(calc('=TBILLYIELD("2008-03-31","2008-06-01",98.45)'), 0.091417);
  near(calc('=TBILLEQ("2008-03-31","2008-06-01",0.0914)'), 0.094151494);
  near(calc('=ODDFPRICE("2008-11-11","2021-03-01","2008-10-15","2009-03-01",0.0785,0.0625,100,2,1)'), 113.597717, 1e-5);
  near(calc('=ODDFYIELD("2008-11-11","2021-03-01","2008-10-15","2009-03-01",0.0575,84.5,100,2,0)'), 0.0772455, 1e-5);
  near(calc('=ODDLPRICE("2008-02-07","2008-06-15","2007-10-15",0.0375,0.0405,100,2,0)'), 99.8782860, 1e-6);
  near(calc('=ODDLYIELD("2008-04-20","2008-06-15","2007-12-24",0.0375,99.875,100,2,0)'), 0.0451922, 1e-5);
  assert.equal(calc('=AMORLINC(2400,"2008-08-19","2008-12-31",300,1,0.15,1)'), 360);
  assert.equal(calc('=AMORDEGRC(2400,"2008-08-19","2008-12-31",300,1,0.15,1)'), 776);
  near(calc('=EUROCONVERT(1,"FRF","DEM",TRUE,3)'), 0.29728616);
  assert.equal(calc('=EUROCONVERT(1.2,"DEM","EUR")'), 0.61);
  assert.equal(errorOf(calc('=EUROCONVERT(1,"XXX","EUR")')), '#VALUE!');
});

test('Bessel functions and complex numbers', () => {
  near(calc('=BESSELJ(1.9,2)'), 0.329925728, 1e-8);
  near(calc('=BESSELI(1.5,1)'), 0.981666428, 1e-8);
  near(calc('=BESSELK(1.5,1)'), 0.277387804, 1e-8);
  near(calc('=BESSELY(2.5,1)'), 0.145918138, 1e-8);
  assert.equal(errorOf(calc('=BESSELY(-1,1)')), '#NUM!');
  assert.equal(calc('=COMPLEX(3,4)'), '3+4i');
  assert.equal(calc('=COMPLEX(3,4,"j")'), '3+4j');
  assert.equal(calc('=COMPLEX(0,1)'), 'i');
  assert.equal(calc('=COMPLEX(1,0)'), '1');
  assert.equal(calc('=IMABS("5+12i")'), 13);
  assert.equal(calc('=IMAGINARY("3+4i")'), 4);
  assert.equal(calc('=IMREAL("6-9i")'), 6);
  near(calc('=IMARGUMENT("3+4i")'), 0.92729522);
  assert.equal(calc('=IMCONJUGATE("3+4i")'), '3-4i');
  assert.equal(calc('=IMSUM("3+4i","5-3i")'), '8+i');
  assert.equal(calc('=IMSUB("13+4j","5+3j")'), '8+j');
  assert.equal(calc('=IMPRODUCT("3+4i","5-3i")'), '27+11i');
  assert.equal(calc('=IMDIV("-238+240i","10+24i")'), '5+12i');
  assert.equal(calc('=IMPOWER("2+3i",3)'), '-46+9.00000000000001i');
  cnear('=IMSQRT("1+i")', 1.09868411346781, +0.455089860562227);
  cnear('=IMEXP("1+i")', 1.46869393991589, +2.28735528717884);
  cnear('=IMLN("3+4i")', 1.6094379124341, +0.927295218001612);
  cnear('=IMLOG10("3+4i")', 0.698970004336019, +0.402719196273373);
  cnear('=IMLOG2("3+4i")', 2.32192809488736, +1.33780421245098);
  cnear('=IMSIN("4+3i")', -7.61923172032141, -6.548120040911);
  cnear('=IMCOS("1+i")', 0.833730025131149, -0.988897705762865);
  cnear('=IMTAN("4+3i")', 0.00490825806749606, +1.00070953606723);
  cnear('=IMCOT("4+3i")', 0.00490118239430441, -0.999266927805902);
  cnear('=IMSEC("4+3i")', -0.0652940278579471, -0.0752249603027732);
  cnear('=IMCSC("4+3i")', -0.0754898329158637, +0.0648774713706355);
  cnear('=IMSINH("4+3i")', -27.0168132580039, +3.85373803791938);
  cnear('=IMCOSH("4+3i")', -27.0349456030742, +3.85115333481178);
  cnear('=IMSECH("4+3i")', -0.0362534969158689, -0.00516434460775318);
  near(calc('=IMREAL(IMCSCH("4+3i"))'), -0.0362748, 1e-5);
  near(calc('=IMAGINARY(IMCSCH("4+3i"))'), -0.0051744, 1e-4);
  assert.equal(errorOf(calc('=IMSUM("1+i","1+j")')), '#VALUE!');
  assert.equal(errorOf(calc('=IMABS("abc")')), '#NUM!');
  assert.equal(errorOf(calc('=IMDIV("1","0")')), '#NUM!');
});

test('double-byte text, full and half width, Thai baht text, readings', () => {
  assert.equal(calc('=LENB("가나a")'), 5);
  assert.equal(calc('=LEN("가나a")'), 3);
  assert.equal(calc('=LEFTB("가나a",4)'), '가나');
  assert.equal(calc('=LEFTB("가나a",3)'), '가 ');
  assert.equal(calc('=RIGHTB("가나a",3)'), '나a');
  assert.equal(calc('=MIDB("가나다",3,2)'), '나');
  assert.equal(calc('=REPLACEB("가나다",3,2,"X")'), '가X다');
  assert.equal(calc('=FINDB("나","가나다")'), 3);
  assert.equal(calc('=SEARCHB("B","가ab")'), 4);
  assert.equal(calc('=ASC("ＡＢＣ　１２３")'), 'ABC 123');
  assert.equal(calc('=ASC("ガ")'), 'ｶﾞ');
  assert.equal(calc('=JIS("ABC ｶﾞ")'), 'ＡＢＣ　ガ');
  assert.equal(calc('=DBCS("x1")'), 'ｘ１');
  assert.equal(calc('=PHONETIC(A1)', [['漢字']]), '漢字');
  assert.equal(calc('=BAHTTEXT(1234)'), 'หนึ่งพันสองร้อยสามสิบสี่บาทถ้วน');
  assert.equal(calc('=BAHTTEXT(21.25)'), 'ยี่สิบเอ็ดบาทยี่สิบห้าสตางค์');
  assert.equal(calc('=BAHTTEXT(11)'), 'สิบเอ็ดบาทถ้วน');
  assert.equal(calc('=BAHTTEXT(0)'), 'ศูนย์บาทถ้วน');
  assert.equal(calc('=DETECTLANGUAGE("안녕하세요, 반갑습니다")'), 'ko');
  assert.equal(calc('=DETECTLANGUAGE("こんにちは世界")'), 'ja');
  assert.equal(calc('=DETECTLANGUAGE("这是中文")'), 'zh');
  assert.equal(calc('=DETECTLANGUAGE("the cat is on the mat")'), 'en');
  assert.equal(calc('=DETECTLANGUAGE("der Hund ist nicht hier")'), 'de');
  assert.equal(calc('=DETECTLANGUAGE("le chat est sur la table")'), 'fr');
});

test('ETS forecasts find the season and continue the pattern', () => {
  // 3 years of a monthly series: trend + a 12-month season.
  const rows = [['t', 'y']];
  for (let i = 0; i < 36; i++) rows.push([i + 1, 100 + i * 2 + 20 * Math.sin((2 * Math.PI * i) / 12)]);
  const env = rows;
  assert.equal(calc('=FORECAST.ETS.SEASONALITY(B2:B37,A2:A37)', env), 12);
  const f = calc('=FORECAST.ETS(40,B2:B37,A2:A37)', env);
  const truth = 100 + 39 * 2 + 20 * Math.sin((2 * Math.PI * 39) / 12);
  near(f, truth, 0.03);
  const ci = calc('=FORECAST.ETS.CONFINT(40,B2:B37,A2:A37,0.95)', env);
  assert.ok(ci > 0 && ci < 15, String(ci));
  assert.ok(calc('=FORECAST.ETS.STAT(B2:B37,A2:A37,1)', env) > 0);
  assert.equal(calc('=FORECAST.ETS.STAT(B2:B37,A2:A37,8)', env), 1);
  assert.ok(calc('=FORECAST.ETS.STAT(B2:B37,A2:A37,7)', env) < 3);
  assert.equal(errorOf(calc('=FORECAST.ETS(40,B2:B3,A2:A3)', env)), '#NUM!');
  near(calc('=NORMSDIST(1)'), 0.841344746);
  near(calc('=NORMSINV(0.908789)'), 1.3333347, 1e-5);
});

test('FILTERXML, IMAGE, SHEET and SHEETS', () => {
  const xml = '<r><i n=""a"">7</i><i n=""b"">8</i><g><i>9</i></g></r>';
  assert.deepEqual(arr(`=FILTERXML("${xml}","//i")`), [[7], [8], [9]]);
  assert.deepEqual(arr(`=FILTERXML("${xml}","/r/i")`), [[7], [8]]);
  assert.equal(calc(`=FILTERXML("${xml}","//i/@n")`), 'a');
  assert.equal(calc(`=FILTERXML("${xml}","//i[@n='b']")`), 8);
  assert.equal(calc(`=FILTERXML("${xml}","/r/i[2]")`), 8);
  assert.equal(errorOf(calc('=FILTERXML("not xml","//a")')), '#VALUE!');
  const pic = calc('=IMAGE("https://example.org/a.png","a flower",3,40,60)');
  assert.ok(isImageValue(pic));
  assert.deepEqual(imageOf(pic), { src: 'https://example.org/a.png', alt: 'a flower', sizing: 3, height: 40, width: 60 });
  assert.equal(formatValue(pic, null), 'a flower');
  assert.equal(errorOf(calc('=IMAGE("ftp://x")')), '#VALUE!');
  setWorkbookInfo(() => ({ names: ['Sales', 'Costs', 'Notes'], current: 'Costs' }));
  setWorkbook((name) => (name === 'NOTES' ? [['a'], [1]] : null));
  try {
    assert.equal(calc('=SHEET()'), 2);
    assert.equal(calc('=SHEET("Notes")'), 3);
    assert.equal(calc('=SHEET(Notes!A1)'), 3);
    assert.equal(calc('=SHEETS()'), 3);
    assert.equal(calc('=SHEETS(A1)'), 1);
    assert.equal(errorOf(calc('=SHEET("None")')), '#N/A');
  } finally { setWorkbookInfo(null); setWorkbook(null); }
});

test('GETPIVOTDATA reads a pivot table made by Insert › Pivot table', () => {
  const data = [['Region', 'Year', 'Sales'], ['East', 2024, 10], ['West', 2024, 5], ['East', 2025, 7], ['West', 2025, 9]];
  const p = pivotTable(data, { r0: 0, c0: 0, r1: 4, c1: 2 }, { rows: 0, cols: 1, value: 2, total: 'Total' });
  const sheet = [p.names, ...p.rows];
  assert.equal(calc('=GETPIVOTDATA("Sales",A1,"Region","East","Year",2025)', sheet), 7);
  assert.equal(calc('=GETPIVOTDATA("Sales",A1,"Region","West")', sheet), 14);
  assert.equal(calc('=GETPIVOTDATA("Sales",A1,"Year","2024")', sheet), 15);
  assert.equal(calc('=GETPIVOTDATA("Sales",A1)', sheet), 31);
  assert.equal(errorOf(calc('=GETPIVOTDATA("Sales",A1,"Region","North")', sheet)), '#REF!');
  const single = pivotTable(data, { r0: 0, c0: 0, r1: 4, c1: 2 }, { rows: 0, value: 2, total: 'Total' });
  assert.equal(calc('=GETPIVOTDATA("Sales",B2,"Region","East")', [single.names, ...single.rows]), 17);
});

test('Data model: formula measures and calculated columns, in CUBE functions and on their own', async () => {
  const { createModel, checkDax } = await import('../../src/domain/data/dax.js');
  const sales = [['Id', 'ProductId', 'Region', 'Qty', 'Price'], [1, 'P1', 'East', 2, 10], [2, 'P2', 'East', 1, 30], [3, 'P1', 'West', 5, 10], [4, 'P3', 'West', 3, 20], [5, 'P2', 'North', 4, 30]];
  const products = [['Code', 'Name', 'Category'], ['P1', 'Pen', 'Office'], ['P2', 'Lamp', 'Home'], ['P3', 'Desk', 'Office']];
  const model = {
    relationships: [{ from: { table: 'Sales', column: 'ProductId' }, to: { table: 'Products', column: 'Code' } }],
    columns: [{ table: 'Sales', name: 'Amount', expression: 'Sales[Qty] * Sales[Price]' }, { table: 'Sales', name: 'Cat', expression: 'RELATED(Products[Category])' }],
    measures: [
      { name: 'Total', expression: 'SUM(Sales[Amount])' },
      { name: 'Units', table: 'Sales', column: 'Qty', agg: 'sum' },
      { name: 'East', expression: 'CALCULATE([Total], Sales[Region] = "East")' },
      { name: 'Share', expression: 'DIVIDE([Total], CALCULATE([Total], ALL(Sales)))' },
      { name: 'Big', expression: 'COUNTROWS(FILTER(Sales, Sales[Amount] >= 50))' },
      { name: 'PerProduct', expression: 'AVERAGEX(VALUES(Sales[ProductId]), [Total])' },
      { name: 'Office', expression: 'CALCULATE([Total], Products[Category] = "Office")' },
      { name: 'Price', expression: 'VAR t = [Total] VAR u = [Units] RETURN t / u' },
      { name: 'Regions', expression: 'CONCATENATEX(VALUES(Sales[Region]), Sales[Region], ",")' },
      { name: 'EastNorth', expression: 'CALCULATE([Total], Sales[Region] IN {"East", "North"})' },
      { name: 'One', expression: 'SELECTEDVALUE(Sales[Region], "many")' },
      { name: 'ByProduct', expression: 'SUMX(Products, [Total])' },
      { name: 'Grade', expression: 'SWITCH(TRUE(), [Total] > 200, "A", [Total] > 100, "B", "C")' },
    ],
  };
  const tables = { SALES: sales, PRODUCTS: products };
  const m = createModel(model, (n) => { const c = tables[n.toUpperCase()]; return c ? { names: c[0], rows: c.slice(1) } : null; });
  const office = [['Products', 'Category', 'Office']]; const west = [['Sales', 'Region', 'West']];
  const value = (name, f = []) => m.measureValue(name, f);
  assert.deepEqual(m.table('Sales').rows.map((r) => r.slice(5)), [[20, 'Office'], [30, 'Home'], [50, 'Office'], [60, 'Office'], [120, 'Home']]);
  assert.deepEqual([value('Total'), value('Total', office), value('Total', west)], [280, 130, 110]);
  assert.deepEqual([value('Units'), value('Units', office)], [15, 10]);
  assert.deepEqual([value('East'), value('East', office), value('East', west)], [50, 20, 50], 'CALCULATE puts its own filter on Region');
  assert.deepEqual([value('Share'), value('Share', office)], [1, 130 / 280]);
  assert.deepEqual([value('Big'), value('Big', office)], [3, 2]);
  assert.deepEqual([value('PerProduct'), value('PerProduct', office), value('PerProduct', west)], [280 / 3, 65, 55]);
  assert.deepEqual([value('Office'), value('Office', west)], [130, 110]);
  assert.equal(value('Price'), 280 / 15);
  assert.deepEqual([value('Regions'), value('Regions', west)], ['East,West,North', 'West']);
  assert.deepEqual([value('EastNorth'), value('EastNorth', office)], [170, 20]);
  assert.deepEqual([value('One'), value('One', west)], ['many', 'West']);
  assert.equal(value('ByProduct'), 280);
  assert.deepEqual([value('Grade'), value('Grade', office), value('Grade', [['Sales', 'Region', 'East']])], ['A', 'B', 'C']);
  assert.equal(m.evaluate('COUNTROWS(Products)'), 3);
  assert.equal(m.evaluate('IFERROR(Products[Name] * 2, -1)', [['Products', 'Code', 'P1']]), -1, 'IFERROR catches text arithmetic');
  assert.deepEqual([m.evaluate('ISNUMBER(SUM(Sales[Qty]))'), m.evaluate('ISTEXT("a")'), m.evaluate('ISTEXT(1)')], [true, true, false]);
  assert.equal(checkDax('SUM(Sales[Qty]'), 'expected:)');
  assert.equal(checkDax('NOPE(1)'), 'noFunction:NOPE');
  assert.equal(checkDax('SUM(Sales[Qty])'), null);
  // In cells: CUBEVALUE with a formula measure and a member of a calculated column.
  setWorkbookInfo(() => ({ names: ['Report', 'Sales', 'Products'], current: 'Report', model }));
  setWorkbook((name) => tables[name] ?? null);
  try {
    const C = 'ThisWorkbookDataModel';
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Total]","[Products].[Category].[Office]")`), 130);
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Share]","[Sales].[Cat].[Home]")`), 150 / 280);
    assert.equal(calc(`=CUBEMEMBER("${C}","[Sales].[Cat].[Home]")`), 'Home');
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Total]","[Sales].[Region].[West]","[Products].[Category].[Office]")`), 110);
  } finally { setWorkbookInfo(null); setWorkbook(null); }
});

test('CUBE functions aggregate the data model through relationships', () => {
  const sales = [['Product', 'Amount', 'Qty'], ['P1', 10, 1], ['P2', 20, 2], ['P1', 5, 1], ['P3', 8, 4]];
  const products = [['Id', 'Category', 'Color'], ['P1', 'Fruit', 'Red'], ['P2', 'Fruit', 'Yellow'], ['P3', 'Tool', 'Gray']];
  const model = { relationships: [{ from: { table: 'Sales', column: 'Product' }, to: { table: 'Products', column: 'Id' } }], measures: [{ name: 'Total', table: 'Sales', column: 'Amount', agg: 'sum' }], kpis: [{ name: 'Revenue', measure: 'Total', goal: 40 }] };
  setWorkbookInfo(() => ({ names: ['Report', 'Sales', 'Products'], current: 'Report', model }));
  setWorkbook((name) => ({ SALES: sales, PRODUCTS: products })[name] ?? null);
  try {
    const C = 'ThisWorkbookDataModel';
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Total]")`), 43);
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Total]","[Products].[Category].[Fruit]")`), 35);
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Sum of Qty]","[Products].[Category].[Tool]")`), 4);
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Count of Amount]","[Sales].[Product].[P1]")`), 2);
    assert.equal(calc(`=CUBEMEMBER("${C}","[Products].[Category].[Fruit]")`), 'Fruit');
    assert.equal(calc(`=CUBEMEMBER("${C}","[Products].[Category].[Fruit]","과일")`), '과일');
    assert.equal(errorOf(calc(`=CUBEMEMBER("${C}","[Products].[Category].[None]")`)), '#N/A');
    // [T].[C].[All]: every member, as a pivot's grand total row names it.
    assert.equal(calc(`=CUBEMEMBER("${C}","[Products].[Category].[All]","Grand Total")`), 'Grand Total');
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Total]","[Products].[Category].[All]")`), 43);
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Total]","[Sales].[Product].[All]")`), 43);
    assert.equal(calc(`=CUBEMEMBERPROPERTY("${C}","[Products].[Id].[P2]","Color")`), 'Yellow');
    assert.equal(calc(`=CUBESETCOUNT(CUBESET("${C}","[Products].[Category].Children"))`), 2);
    assert.equal(calc(`=CUBERANKEDMEMBER("${C}","{[Products].[Id].[P1],[Products].[Id].[P3]}",2)`), 'P3');
    assert.equal(calc(`=CUBEKPIMEMBER("${C}","Revenue",1)`), 43);
    assert.equal(calc(`=CUBEKPIMEMBER("${C}","Revenue",3)`), 1);
    // A CUBEMEMBER in another cell is read as its member, not its caption.
    const cells = [['x', 'y'], ['', '']];
    const formulas = { '1,0': `=CUBEMEMBER("${C}","[Products].[Category].[Tool]","도구")`, '1,1': `=CUBEVALUE("${C}","[Measures].[Total]",A2)` };
    const out = recalc(cells, formulas);
    assert.equal(out[1][0], '도구');
    assert.equal(out[1][1], 8);
  } finally { setWorkbookInfo(null); setWorkbook(null); }
});

test('WEBSERVICE, STOCKHISTORY, TRANSLATE and RTD read through the host; #BUSY! while waiting', () => {
  const asked = [];
  const cache = { web: { 'https://example.org/v': '42' }, translate: { [JSON.stringify({ text: 'hello', from: 'en', to: 'ko' })]: '안녕하세요' }, quote: { AAPL: 190.5 } };
  setExternal((kind, key) => { asked.push(kind); if (kind === 'stock') return { name: 'Apple', rows: [[45292, 10, 9, 11, 8, 1000], [45293, 12, 10, 13, 9, 1100]] }; return cache[kind]?.[key]; });
  try {
    assert.equal(calc('=WEBSERVICE("https://example.org/v")'), '42');
    assert.equal(errorOf(calc('=WEBSERVICE("https://example.org/other")')), '#BUSY!');
    assert.equal(errorOf(calc('=WEBSERVICE("file:///c:/x")')), '#VALUE!');
    assert.deepEqual(arr('=STOCKHISTORY("AAPL","2024-01-01","2024-01-02")'), [['Date', 'Close'], [45292, 10], [45293, 12]]);
    assert.deepEqual(arr('=STOCKHISTORY("AAPL","2024-01-01","2024-01-02",0,0,0,3,5)'), [[45292, 11, 1000], [45293, 13, 1100]]);
    assert.deepEqual(arr('=STOCKHISTORY("AAPL","2024-01-01",,0,2,1)')[0], ['Apple']);
    assert.equal(calc('=TRANSLATE("hello","en","ko")'), '안녕하세요');
    assert.equal(calc('=TRANSLATE("same","en","en")'), 'same');
    assert.equal(calc('=RTD("mychartmaster.rtd",,"quote","aapl")'), 190.5);
    assert.ok(calc('=RTD("mychartmaster.rtd",,"time")') > 45000);
    assert.equal(errorOf(calc('=RTD("other.server",,"x")')), '#N/A');
    assert.ok(asked.includes('web') && asked.includes('stock') && asked.includes('translate') && asked.includes('quote'));
  } finally { setExternal(null); }
  assert.equal(errorOf(calc('=WEBSERVICE("https://example.org/v")')), '#CONNECT!');
});

test('REGISTER.ID and CALL run the file\'s own LAMBDA names (no outside code)', () => {
  withNames({ ADDTAX: '=LAMBDA(x, x*1.1)', RATE: '=0.5' }, () => {
    const id = calc('=REGISTER.ID("ThisWorkbook","AddTax")');
    assert.ok(Number.isInteger(id) && id > 1000);
    near(calc(`=CALL(${id},100)`), 110);
    near(calc('=CALL("ThisWorkbook","AddTax","BB",50)'), 55);
    assert.equal(errorOf(calc('=REGISTER.ID("user32.dll","MessageBoxA")')), '#VALUE!');
    assert.equal(errorOf(calc('=REGISTER.ID("ThisWorkbook","Rate")')), '#VALUE!');
    assert.equal(errorOf(calc('=CALL("ThisWorkbook","Missing","B",1)')), '#VALUE!');
  });
});
