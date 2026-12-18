//! Data analysis tools: descriptive statistics, histogram, correlation, covariance, regression,
//! t-, z- and F-tests, ANOVA, moving average, exponential smoothing, random numbers, sampling,
//! rank and percentile, and Fourier analysis.
//!
//! Each tool reads its input ranges from the workbook and returns a table of values ([`Output`]);
//! the `analysis` op (anaops.rs) writes the table to a new sheet or to a range. The values are
//! static, as the spreadsheet program's tools write them.

use crate::model::Doc;
use crate::value::{ErrKind, Value};
use serde_json::Value as Json;

/// A finished table: rows of values plus formats, bold cells and charts (cell offsets in the table).
#[derive(Debug, Default, Clone)]
pub struct Output {
    pub rows: Vec<Vec<Value>>,
    pub formats: Vec<(u32, u32, &'static str)>,
    pub bold: Vec<(u32, u32)>,
    pub charts: Vec<ChartOut>,
}

/// A chart over part of the output (rows r1‥r2, columns c1‥c2; the first row holds the headers).
#[derive(Debug, Clone)]
pub struct ChartOut {
    pub kind: &'static str,
    pub title: String,
    pub r1: u32,
    pub c1: u32,
    pub r2: u32,
    pub c2: u32,
}

impl Output {
    fn row(&mut self, cells: Vec<Value>) -> u32 {
        self.rows.push(cells);
        (self.rows.len() - 1) as u32
    }
    fn head(&mut self, cells: Vec<Value>) -> u32 {
        let r = self.row(cells);
        for c in 0..self.rows[r as usize].len() {
            self.bold.push((r, c as u32));
        }
        r
    }
    fn blank(&mut self) {
        self.rows.push(vec![]);
    }
    /// Puts a value at (r, c), growing the table.
    fn put(&mut self, r: u32, c: u32, v: Value) {
        while self.rows.len() <= r as usize {
            self.rows.push(vec![]);
        }
        let row = &mut self.rows[r as usize];
        while row.len() <= c as usize {
            row.push(Value::Empty);
        }
        row[c as usize] = v;
    }
    pub fn width(&self) -> u32 {
        self.rows.iter().map(|r| r.len()).max().unwrap_or(0) as u32
    }
}

fn s(t: impl Into<String>) -> Value {
    Value::Str(t.into())
}
fn n(v: f64) -> Value {
    if v.is_finite() {
        Value::Num(v)
    } else if v.is_nan() {
        Value::Err(ErrKind::Num)
    } else {
        Value::Err(ErrKind::Div0)
    }
}
fn na() -> Value {
    Value::Err(ErrKind::NA)
}

/// The labels the tools write, in English and Korean.
fn tr(ko: bool, en: &str) -> String {
    if !ko {
        return en.to_string();
    }
    let k = match en {
        "Mean" => "평균",
        "Standard Error" => "표준 오차",
        "Median" => "중앙값",
        "Mode" => "최빈값",
        "Standard Deviation" => "표준 편차",
        "Sample Variance" => "분산",
        "Kurtosis" => "첨도",
        "Skewness" => "왜도",
        "Range" => "범위",
        "Minimum" => "최소값",
        "Maximum" => "최대값",
        "Sum" => "합",
        "Count" => "관측수",
        "Largest" => "번째 큰 값",
        "Smallest" => "번째 작은 값",
        "Confidence Level" => "신뢰 수준",
        "Column" => "열",
        "Row" => "행",
        "Bin" => "계급",
        "Frequency" => "빈도수",
        "Cumulative %" => "누적 %",
        "More" => "기타",
        "Histogram" => "히스토그램",
        "SUMMARY OUTPUT" => "요약 출력",
        "Regression Statistics" => "회귀분석 통계량",
        "Multiple R" => "다중 상관계수",
        "R Square" => "결정계수",
        "Adjusted R Square" => "조정된 결정계수",
        "Observations" => "관측수",
        "ANOVA" => "분산 분석",
        "df" => "자유도",
        "SS" => "제곱합",
        "MS" => "제곱 평균",
        "F" => "F 비",
        "Significance F" => "유의한 F",
        "Regression" => "회귀",
        "Residual" => "잔차",
        "Total" => "계",
        "Coefficients" => "계수",
        "t Stat" => "t 통계량",
        "P-value" => "P-값",
        "Lower" => "하위",
        "Upper" => "상위",
        "Intercept" => "Y 절편",
        "RESIDUAL OUTPUT" => "잔차 출력",
        "Observation" => "관측값",
        "Predicted" => "예측치",
        "Residuals" => "잔차",
        "Standard Residuals" => "표준 잔차",
        "Line Fit Plot" => "선적합도",
        "Variable 1" => "변수 1",
        "Variable 2" => "변수 2",
        "Variance" => "분산",
        "Pearson Correlation" => "피어슨 상관 계수",
        "Pooled Variance" => "공동(Pooled) 분산",
        "Hypothesized Mean Difference" => "가설 평균차",
        "t Critical one-tail" => "t 기각치 단측 검정",
        "t Critical two-tail" => "t 기각치 양측 검정",
        "P(T<=t) one-tail" => "P(T<=t) 단측 검정",
        "P(T<=t) two-tail" => "P(T<=t) 양측 검정",
        "t-Test: Paired Two Sample for Means" => "t-검정: 쌍체 비교",
        "t-Test: Two-Sample Assuming Equal Variances" => "t-검정: 등분산 가정 두집단",
        "t-Test: Two-Sample Assuming Unequal Variances" => "t-검정: 이분산 가정 두집단",
        "z-Test: Two Sample for Means" => "z-검정: 평균에 대한 두 집단",
        "Known Variance" => "기지의 분산",
        "z" => "z 통계량",
        "P(Z<=z) one-tail" => "P(Z<=z) 단측 검정",
        "z Critical one-tail" => "z 기각치 단측 검정",
        "P(Z<=z) two-tail" => "P(Z<=z) 양측 검정",
        "z Critical two-tail" => "z 기각치 양측 검정",
        "F-Test Two-Sample for Variances" => "F-검정: 분산에 대한 두 집단",
        "P(F<=f) one-tail" => "P(F<=f) 단측 검정",
        "F Critical one-tail" => "F 기각치: 단측 검정",
        "Anova: Single Factor" => "분산 분석: 일원 배치법",
        "Anova: Two-Factor Without Replication" => "분산 분석: 반복 없는 이원 배치법",
        "Anova: Two-Factor With Replication" => "분산 분석: 반복 있는 이원 배치법",
        "SUMMARY" => "요약표",
        "Groups" => "인자의 수준",
        "Average" => "평균",
        "Source of Variation" => "변동의 요인",
        "F crit" => "F 기각치",
        "Between Groups" => "처리",
        "Within Groups" => "잔차",
        "Rows" => "인자 A(행)",
        "Columns" => "인자 B(열)",
        "Error" => "잔차",
        "Sample" => "인자 A(행)",
        "Interaction" => "교호작용",
        "Within" => "잔차",
        "Forecast" => "예측",
        "Actual" => "실제",
        "Standard Errors" => "표준 오차",
        "Moving Average" => "이동 평균",
        "Exponential Smoothing" => "지수 평활",
        "Point" => "순위",
        "Rank" => "등수",
        "Percent" => "백분율",
        "Sample values" => "표본",
        "Correlation" => "상관 분석",
        "Covariance" => "공분산",
        _ => en,
    };
    k.to_string()
}

// ───────────────────────── distributions (self-contained)

fn ln_gamma(x: f64) -> f64 {
    const G: [f64; 9] = [
        0.999_999_999_999_809_9,
        676.520_368_121_885_1,
        -1_259.139_216_722_402_8,
        771.323_428_777_653_1,
        -176.615_029_162_140_6,
        12.507_343_278_686_905,
        -0.138_571_095_265_720_12,
        9.984_369_578_019_572e-6,
        1.505_632_735_149_311_6e-7,
    ];
    if x < 0.5 {
        return (std::f64::consts::PI / (std::f64::consts::PI * x).sin()).abs().ln() - ln_gamma(1.0 - x);
    }
    let x = x - 1.0;
    let mut a = G[0];
    let t = x + 7.5;
    for (i, g) in G.iter().enumerate().skip(1) {
        a += g / (x + i as f64);
    }
    0.5 * (2.0 * std::f64::consts::PI).ln() + (x + 0.5) * t.ln() - t + a.ln()
}

fn beta_cf(a: f64, b: f64, x: f64) -> f64 {
    let (qab, qap, qam) = (a + b, a + 1.0, a - 1.0);
    let tiny = 1e-300;
    let mut c = 1.0;
    let mut d = 1.0 - qab * x / qap;
    if d.abs() < tiny {
        d = tiny;
    }
    d = 1.0 / d;
    let mut h = d;
    for m in 1..400 {
        let m = m as f64;
        let m2 = 2.0 * m;
        let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
        d = 1.0 + aa * d;
        if d.abs() < tiny {
            d = tiny;
        }
        c = 1.0 + aa / c;
        if c.abs() < tiny {
            c = tiny;
        }
        d = 1.0 / d;
        h *= d * c;
        let aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
        d = 1.0 + aa * d;
        if d.abs() < tiny {
            d = tiny;
        }
        c = 1.0 + aa / c;
        if c.abs() < tiny {
            c = tiny;
        }
        d = 1.0 / d;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 1e-15 {
            break;
        }
    }
    h
}

/// The regularized incomplete beta function I_x(a, b).
fn beta_inc(a: f64, b: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let bt = (ln_gamma(a + b) - ln_gamma(a) - ln_gamma(b) + a * x.ln() + b * (1.0 - x).ln()).exp();
    if x < (a + 1.0) / (a + b + 2.0) {
        bt * beta_cf(a, b, x) / a
    } else {
        1.0 - bt * beta_cf(b, a, 1.0 - x) / b
    }
}

/// Student's t: P(T ≤ t).
pub fn t_cdf(t: f64, df: f64) -> f64 {
    let x = df / (df + t * t);
    let tail = 0.5 * beta_inc(df / 2.0, 0.5, x);
    if t > 0.0 {
        1.0 - tail
    } else {
        tail
    }
}

/// F distribution: P(F ≤ f).
pub fn f_cdf(f: f64, d1: f64, d2: f64) -> f64 {
    if f <= 0.0 {
        return 0.0;
    }
    beta_inc(d1 / 2.0, d2 / 2.0, d1 * f / (d1 * f + d2))
}

fn erfc(x: f64) -> f64 {
    // Continued fraction for large |x|, series otherwise (double precision).
    let z = x.abs();
    let r = if z < 2.5 {
        // erf by its Taylor series.
        let mut sum = z;
        let mut term = z;
        let z2 = z * z;
        let mut k = 0.0;
        loop {
            k += 1.0;
            term *= -z2 / k;
            let add = term / (2.0 * k + 1.0);
            sum += add;
            if add.abs() <= 1e-17 * sum.abs() || k > 300.0 {
                break;
            }
        }
        1.0 - 2.0 / std::f64::consts::PI.sqrt() * sum
    } else {
        // Lentz on the continued fraction erfc(z) = exp(-z²)/√π · 1/(z + 1/2/(z + 1/(z + 3/2/(z + …)))).
        let mut f = z;
        let tiny = 1e-300;
        let mut c = z;
        let mut d = 0.0;
        for k in 1..300 {
            let a = k as f64 / 2.0;
            d = z + a * d;
            if d.abs() < tiny {
                d = tiny;
            }
            c = z + a / c;
            if c.abs() < tiny {
                c = tiny;
            }
            d = 1.0 / d;
            let del = c * d;
            f *= del;
            if (del - 1.0).abs() < 1e-16 {
                break;
            }
        }
        (-z * z).exp() / std::f64::consts::PI.sqrt() / f
    };
    if x < 0.0 {
        2.0 - r
    } else {
        r
    }
}

/// Standard normal: P(Z ≤ z).
pub fn norm_cdf(z: f64) -> f64 {
    0.5 * erfc(-z / std::f64::consts::SQRT_2)
}

/// Inverts an increasing cdf on (lo, hi) by bisection.
fn invert(p: f64, mut lo: f64, mut hi: f64, cdf: impl Fn(f64) -> f64) -> f64 {
    while cdf(hi) < p && hi < 1e12 {
        hi *= 2.0;
    }
    while cdf(lo) > p && lo > -1e12 {
        lo *= 2.0;
    }
    for _ in 0..200 {
        let m = 0.5 * (lo + hi);
        if cdf(m) < p {
            lo = m;
        } else {
            hi = m;
        }
        if hi - lo < 1e-14 * (1.0 + m.abs()) {
            break;
        }
    }
    0.5 * (lo + hi)
}

pub fn norm_inv(p: f64) -> f64 {
    invert(p, -10.0, 10.0, norm_cdf)
}
pub fn t_inv(p: f64, df: f64) -> f64 {
    invert(p, -10.0, 10.0, |t| t_cdf(t, df))
}
pub fn f_inv(p: f64, d1: f64, d2: f64) -> f64 {
    invert(p, 0.0, 10.0, |f| f_cdf(f, d1, d2))
}

// ───────────────────────── basic statistics

fn mean(x: &[f64]) -> f64 {
    x.iter().sum::<f64>() / x.len() as f64
}
fn var(x: &[f64]) -> f64 {
    let m = mean(x);
    x.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / (x.len() as f64 - 1.0)
}
fn var_p(x: &[f64]) -> f64 {
    let m = mean(x);
    x.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / x.len() as f64
}
fn ss(x: &[f64]) -> f64 {
    let m = mean(x);
    x.iter().map(|v| (v - m) * (v - m)).sum::<f64>()
}
fn median(x: &[f64]) -> f64 {
    let mut v = x.to_vec();
    v.sort_by(|a, b| a.total_cmp(b));
    let k = v.len();
    if k % 2 == 1 {
        v[k / 2]
    } else {
        (v[k / 2 - 1] + v[k / 2]) / 2.0
    }
}
/// The first value that occurs most often (more than once), as the spreadsheet program's MODE.
fn mode(x: &[f64]) -> Option<f64> {
    let mut best: Option<(f64, usize)> = None;
    for (i, a) in x.iter().enumerate() {
        let c = x.iter().filter(|b| *b == a).count();
        if c > 1 && best.is_none_or(|(_, bc)| c > bc) && !x[..i].contains(a) {
            best = Some((*a, c));
        }
    }
    best.map(|b| b.0)
}
fn kurt(x: &[f64]) -> f64 {
    let k = x.len() as f64;
    let (m, sd) = (mean(x), var(x).sqrt());
    let s4: f64 = x.iter().map(|v| ((v - m) / sd).powi(4)).sum();
    k * (k + 1.0) / ((k - 1.0) * (k - 2.0) * (k - 3.0)) * s4 - 3.0 * (k - 1.0) * (k - 1.0) / ((k - 2.0) * (k - 3.0))
}
fn skew(x: &[f64]) -> f64 {
    let k = x.len() as f64;
    let (m, sd) = (mean(x), var(x).sqrt());
    let s3: f64 = x.iter().map(|v| ((v - m) / sd).powi(3)).sum();
    k / ((k - 1.0) * (k - 2.0)) * s3
}
fn cov_p(x: &[f64], y: &[f64]) -> f64 {
    let (mx, my) = (mean(x), mean(y));
    x.iter().zip(y).map(|(a, b)| (a - mx) * (b - my)).sum::<f64>() / x.len() as f64
}
fn correl(x: &[f64], y: &[f64]) -> f64 {
    cov_p(x, y) / (var_p(x) * var_p(y)).sqrt()
}

// ───────────────────────── reading the input

/// A parameter as text / number / bool.
fn ptext<'a>(p: &'a Json, k: &str) -> &'a str {
    p.get(k).and_then(|v| v.as_str()).unwrap_or("")
}
fn pnum(p: &Json, k: &str, def: f64) -> f64 {
    match p.get(k) {
        Some(Json::Number(v)) => v.as_f64().unwrap_or(def),
        Some(Json::String(t)) => t.trim().parse().unwrap_or(def),
        _ => def,
    }
}
fn pbool(p: &Json, k: &str) -> bool {
    p.get(k).and_then(|v| v.as_bool()).unwrap_or(false)
}

/// A range's cells as a grid of values.
fn grid(doc: &Doc, home: usize, text: &str) -> Result<Vec<Vec<Value>>, String> {
    if text.trim().is_empty() {
        return Err("invalid: an input range is needed".into());
    }
    let (si, r) = crate::pivot::resolve(doc, home, text).ok_or_else(|| format!("invalid: bad range {text}"))?;
    let sheet = &doc.sheets[si];
    // Clip whole rows / columns to the used area.
    let (mut r2, mut c2) = (r.r2, r.c2);
    let (ur, uc) = sheet.cells.keys().fold((0u32, 0u32), |(a, b), (rr, cc)| (a.max(*rr), b.max(*cc)));
    r2 = r2.min(ur.max(r.r1));
    c2 = c2.min(uc.max(r.c1));
    if (r2 - r.r1 + 1) as u64 * (c2 - r.c1 + 1) as u64 > 2_000_000 {
        return Err("invalid: the input range is too large".into());
    }
    Ok((r.r1..=r2).map(|rr| (r.c1..=c2).map(|cc| sheet.value(rr, cc).clone()).collect()).collect())
}

fn num_of(v: &Value) -> Option<f64> {
    match v {
        Value::Num(x) => Some(*x),
        Value::Bool(b) => Some(*b as u8 as f64),
        _ => None,
    }
}

fn label_text(v: &Value) -> String {
    match v {
        Value::Num(x) => crate::value::num_text(*x),
        Value::Empty => String::new(),
        other => other.plain_text(),
    }
}

/// Splits an input range into named numeric series (by columns or rows; blanks skipped).
fn series(doc: &Doc, home: usize, text: &str, by_rows: bool, labels: bool, ko: bool) -> Result<Vec<(String, Vec<f64>)>, String> {
    let g = grid(doc, home, text)?;
    let (h, w) = (g.len(), g.first().map_or(0, |r| r.len()));
    let count = if by_rows { h } else { w };
    let mut out = Vec::new();
    for i in 0..count {
        let line: Vec<&Value> = if by_rows { g[i].iter().collect() } else { g.iter().map(|r| &r[i]).collect() };
        let (name, body) = if labels {
            (label_text(line[0]), &line[1..])
        } else {
            (format!("{} {}", tr(ko, if by_rows { "Row" } else { "Column" }), i + 1), &line[..])
        };
        let mut vals = Vec::new();
        for v in body {
            match v {
                Value::Empty => {}
                v => match num_of(v) {
                    Some(x) => vals.push(x),
                    None => return Err("invalid: the input range contains non-numeric data".into()),
                },
            }
        }
        out.push((name, vals));
    }
    Ok(out)
}

/// One series (the first column or row of the range).
fn one(doc: &Doc, home: usize, text: &str, labels: bool, ko: bool) -> Result<(String, Vec<f64>), String> {
    let g = grid(doc, home, text)?;
    let by_rows = g.len() == 1 && g[0].len() > 1;
    let mut all = series(doc, home, text, by_rows, labels, ko)?;
    if all.is_empty() {
        return Err("invalid: the input range is empty".into());
    }
    Ok(all.remove(0))
}

// ───────────────────────── the tools

/// Runs `tool` with parameters `p` on the sheet `home` of `doc`. `seed` drives random numbers.
pub fn run(doc: &Doc, home: usize, tool: &str, p: &Json, ko: bool, seed: u64) -> Result<Output, String> {
    let labels = pbool(p, "labels");
    let by_rows = ptext(p, "grouped") == "rows";
    let alpha = pnum(p, "alpha", 0.05);
    if !(0.0..1.0).contains(&alpha) || alpha == 0.0 {
        return Err("invalid: alpha must be between 0 and 1".into());
    }
    let input = ptext(p, "input");
    match tool {
        "descriptive" => descriptive(&series(doc, home, input, by_rows, labels, ko)?, p, ko),
        "histogram" => histogram(doc, home, p, labels, ko),
        "correlation" | "covariance" => matrix(&series(doc, home, input, by_rows, labels, ko)?, tool == "correlation"),
        "regression" => regression(doc, home, p, labels, ko),
        "tTestPaired" | "tTestEqual" | "tTestUnequal" | "zTest" | "fTest" => {
            let a = one(doc, home, input, labels, ko)?;
            let b = one(doc, home, ptext(p, "input2"), labels, ko)?;
            two_sample(tool, &a, &b, p, alpha, labels, ko)
        }
        "anova1" => anova1(&series(doc, home, input, by_rows, labels, ko)?, alpha, ko),
        "anova2" => anova2(doc, home, input, labels, alpha, ko),
        "anova2rep" => anova2rep(doc, home, input, pnum(p, "rows", 0.0) as usize, alpha, ko),
        "movingAverage" => moving(doc, home, p, labels, ko),
        "smoothing" => smoothing(doc, home, p, labels, ko),
        "random" => random(doc, home, p, seed),
        "sampling" => sampling(doc, home, p, labels, seed, ko),
        "rank" => rank(&series(doc, home, input, by_rows, labels, ko)?, ko),
        "fourier" => fourier(doc, home, input, labels, pbool(p, "inverse")),
        other => Err(format!("invalid: unknown analysis tool {other}")),
    }
}

fn descriptive(cols: &[(String, Vec<f64>)], p: &Json, ko: bool) -> Result<Output, String> {
    let summary = p.get("summary").and_then(|v| v.as_bool()).unwrap_or(true);
    let conf = pnum(p, "confidence", 0.0);
    let kth_l = pnum(p, "kthLargest", 0.0) as usize;
    let kth_s = pnum(p, "kthSmallest", 0.0) as usize;
    let mut o = Output::default();
    for (i, (name, x)) in cols.iter().enumerate() {
        let c = (i * 2) as u32;
        o.put(0, c, s(name.clone()));
        o.bold.push((0, c));
        let mut r = 2;
        let mut line = |o: &mut Output, label: String, v: Value| {
            o.put(r, c, s(label));
            o.put(r, c + 1, v);
            r += 1;
        };
        let k = x.len() as f64;
        if summary {
            let lab = |e: &str| tr(ko, e);
            if x.is_empty() {
                line(&mut o, lab("Count"), n(0.0));
                continue;
            }
            let (mn, mx) = (x.iter().cloned().fold(f64::INFINITY, f64::min), x.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
            line(&mut o, lab("Mean"), n(mean(x)));
            line(&mut o, lab("Standard Error"), n((var(x) / k).sqrt()));
            line(&mut o, lab("Median"), n(median(x)));
            line(&mut o, lab("Mode"), mode(x).map(n).unwrap_or_else(na));
            line(&mut o, lab("Standard Deviation"), n(var(x).sqrt()));
            line(&mut o, lab("Sample Variance"), n(var(x)));
            line(&mut o, lab("Kurtosis"), if k > 3.0 { n(kurt(x)) } else { Value::Err(ErrKind::Div0) });
            line(&mut o, lab("Skewness"), if k > 2.0 { n(skew(x)) } else { Value::Err(ErrKind::Div0) });
            line(&mut o, lab("Range"), n(mx - mn));
            line(&mut o, lab("Minimum"), n(mn));
            line(&mut o, lab("Maximum"), n(mx));
            line(&mut o, lab("Sum"), n(x.iter().sum()));
            line(&mut o, lab("Count"), n(k));
        }
        let mut sorted = x.clone();
        sorted.sort_by(|a, b| b.total_cmp(a));
        if kth_l > 0 {
            let v = sorted.get(kth_l - 1).copied().map(n).unwrap_or(Value::Err(ErrKind::Num));
            line(&mut o, if ko { format!("{kth_l}{}", tr(ko, "Largest")) } else { format!("Largest({kth_l})") }, v);
        }
        if kth_s > 0 {
            let v = if kth_s <= sorted.len() { n(sorted[sorted.len() - kth_s]) } else { Value::Err(ErrKind::Num) };
            line(&mut o, if ko { format!("{kth_s}{}", tr(ko, "Smallest")) } else { format!("Smallest({kth_s})") }, v);
        }
        if conf > 0.0 && conf < 100.0 && k > 1.0 {
            let t = t_inv(1.0 - (1.0 - conf / 100.0) / 2.0, k - 1.0);
            line(&mut o, format!("{}({:.1}%)", tr(ko, "Confidence Level"), conf), n(t * (var(x) / k).sqrt()));
        }
    }
    Ok(o)
}

fn histogram(doc: &Doc, home: usize, p: &Json, labels: bool, ko: bool) -> Result<Output, String> {
    let (_, x) = one(doc, home, ptext(p, "input"), labels, ko)?;
    if x.is_empty() {
        return Err("invalid: the input range has no numbers".into());
    }
    let bins: Vec<f64> = if ptext(p, "bins").trim().is_empty() {
        let mn = x.iter().cloned().fold(f64::INFINITY, f64::min);
        let mx = x.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let k = ((x.len() as f64).sqrt().round() as usize).max(1);
        let w = (mx - mn) / k as f64;
        if w == 0.0 {
            vec![mn]
        } else {
            (0..=k).map(|i| if i == k { mx } else { mn + w * i as f64 }).collect()
        }
    } else {
        let (_, mut b) = one(doc, home, ptext(p, "bins"), labels, ko)?;
        b.sort_by(|a, c| a.total_cmp(c));
        b.dedup();
        b
    };
    let mut freq = vec![0usize; bins.len() + 1];
    for v in &x {
        let i = bins.iter().position(|b| v <= b).unwrap_or(bins.len());
        freq[i] += 1;
    }
    let cumulative = pbool(p, "cumulative");
    let pareto = pbool(p, "pareto");
    let total = x.len() as f64;
    let mut o = Output::default();
    let mut head = vec![s(tr(ko, "Bin")), s(tr(ko, "Frequency"))];
    if cumulative {
        head.push(s(tr(ko, "Cumulative %")));
    }
    let width = head.len() as u32;
    o.head(head);
    let label = |i: usize| if i < bins.len() { n(bins[i]) } else { s(tr(ko, "More")) };
    let mut acc = 0.0;
    for (i, f) in freq.iter().enumerate() {
        acc += *f as f64;
        let mut row = vec![label(i), n(*f as f64)];
        if cumulative {
            row.push(n(acc / total));
            o.formats.push(((i + 1) as u32, 2, "0.00%"));
        }
        o.row(row);
    }
    if pareto {
        let c0 = width + 1;
        o.put(0, c0, s(tr(ko, "Bin")));
        o.put(0, c0 + 1, s(tr(ko, "Frequency")));
        o.bold.push((0, c0));
        o.bold.push((0, c0 + 1));
        if cumulative {
            o.put(0, c0 + 2, s(tr(ko, "Cumulative %")));
            o.bold.push((0, c0 + 2));
        }
        let mut idx: Vec<usize> = (0..freq.len()).collect();
        idx.sort_by(|a, b| freq[*b].cmp(&freq[*a]).then(a.cmp(b)));
        let mut acc = 0.0;
        for (k, i) in idx.iter().enumerate() {
            let r = (k + 1) as u32;
            o.put(r, c0, label(*i));
            o.put(r, c0 + 1, n(freq[*i] as f64));
            acc += freq[*i] as f64;
            if cumulative {
                o.put(r, c0 + 2, n(acc / total));
                o.formats.push((r, c0 + 2, "0.00%"));
            }
        }
    }
    if pbool(p, "chart") {
        o.charts.push(ChartOut { kind: "column", title: tr(ko, "Histogram"), r1: 0, c1: 0, r2: freq.len() as u32, c2: 1 });
    }
    Ok(o)
}

fn matrix(cols: &[(String, Vec<f64>)], corr: bool) -> Result<Output, String> {
    let k = cols.len();
    if k < 1 {
        return Err("invalid: the input range is empty".into());
    }
    let len = cols[0].1.len();
    if cols.iter().any(|c| c.1.len() != len) || len < 2 {
        return Err("invalid: each column needs the same number of values (two or more)".into());
    }
    let mut o = Output::default();
    let mut head = vec![Value::Empty];
    head.extend(cols.iter().map(|c| s(c.0.clone())));
    o.head(head);
    for i in 0..k {
        let mut row = vec![s(cols[i].0.clone())];
        o.bold.push(((i + 1) as u32, 0));
        for j in 0..=i {
            row.push(n(if corr { correl(&cols[i].1, &cols[j].1) } else { cov_p(&cols[i].1, &cols[j].1) }));
        }
        o.row(row);
    }
    Ok(o)
}

/// Inverts a square matrix (Gauss–Jordan with partial pivoting).
fn inverse(mut a: Vec<Vec<f64>>) -> Option<Vec<Vec<f64>>> {
    let k = a.len();
    let mut inv: Vec<Vec<f64>> = (0..k).map(|i| (0..k).map(|j| if i == j { 1.0 } else { 0.0 }).collect()).collect();
    let scale = a.iter().flatten().fold(0.0f64, |m, v| m.max(v.abs())).max(1e-300);
    for c in 0..k {
        let p = (c..k).max_by(|x, y| a[*x][c].abs().total_cmp(&a[*y][c].abs()))?;
        if a[p][c].abs() < 1e-13 * scale {
            return None;
        }
        a.swap(c, p);
        inv.swap(c, p);
        let d = a[c][c];
        for j in 0..k {
            a[c][j] /= d;
            inv[c][j] /= d;
        }
        for r in 0..k {
            if r != c {
                let f = a[r][c];
                if f != 0.0 {
                    for j in 0..k {
                        a[r][j] -= f * a[c][j];
                        inv[r][j] -= f * inv[c][j];
                    }
                }
            }
        }
    }
    Some(inv)
}

/// Least squares fit; returns coefficients (intercept first when `constant`).
pub struct Fit {
    pub coef: Vec<f64>,
    pub se: Vec<f64>,
    pub ss_reg: f64,
    pub ss_res: f64,
    pub df_reg: f64,
    pub df_res: f64,
    pub predicted: Vec<f64>,
}

pub fn least_squares(y: &[f64], xs: &[Vec<f64>], constant: bool) -> Result<Fit, String> {
    let nobs = y.len();
    let k = xs.len() + constant as usize;
    if nobs <= k {
        return Err("invalid: there are too few observations for the regression".into());
    }
    let row = |i: usize| -> Vec<f64> {
        let mut r = Vec::with_capacity(k);
        if constant {
            r.push(1.0);
        }
        r.extend(xs.iter().map(|x| x[i]));
        r
    };
    let mut xtx = vec![vec![0.0; k]; k];
    let mut xty = vec![0.0; k];
    for i in 0..nobs {
        let r = row(i);
        for a in 0..k {
            xty[a] += r[a] * y[i];
            for b in 0..k {
                xtx[a][b] += r[a] * r[b];
            }
        }
    }
    let inv = inverse(xtx).ok_or("invalid: the X variables are collinear")?;
    let coef: Vec<f64> = (0..k).map(|a| (0..k).map(|b| inv[a][b] * xty[b]).sum()).collect();
    let predicted: Vec<f64> = (0..nobs).map(|i| row(i).iter().zip(&coef).map(|(a, b)| a * b).sum()).collect();
    let ss_res: f64 = y.iter().zip(&predicted).map(|(a, b)| (a - b) * (a - b)).sum();
    let ss_tot: f64 = if constant { ss(y) } else { y.iter().map(|v| v * v).sum() };
    let df_reg = xs.len() as f64;
    let df_res = nobs as f64 - k as f64;
    let mse = ss_res / df_res;
    let se = (0..k).map(|a| (inv[a][a] * mse).max(0.0).sqrt()).collect();
    Ok(Fit { coef, se, ss_reg: ss_tot - ss_res, ss_res, df_reg, df_res, predicted })
}

fn anova_rows(o: &mut Output, ko: bool, rows: &[(&str, f64, f64)], total: (f64, f64), with_f: bool, alpha: f64, crit: bool) {
    // rows: (label, SS, df); the first row's MS is tested against the last row's MS.
    let mut head = vec![s(tr(ko, "Source of Variation")), s(tr(ko, "SS")), s(tr(ko, "df")), s(tr(ko, "MS"))];
    if with_f {
        head.extend([s(tr(ko, "F")), s(tr(ko, "P-value"))]);
        if crit {
            head.push(s(tr(ko, "F crit")));
        }
    }
    o.head(head);
    let (err_ss, err_df) = (rows[rows.len() - 1].1, rows[rows.len() - 1].2);
    let mse = err_ss / err_df;
    for (i, (lab, ssv, df)) in rows.iter().enumerate() {
        let ms = ssv / df;
        let mut row = vec![s(tr(ko, lab)), n(*ssv), n(*df), n(ms)];
        if with_f && i + 1 < rows.len() {
            let f = ms / mse;
            row.push(n(f));
            row.push(n(1.0 - f_cdf(f, *df, err_df)));
            if crit {
                row.push(n(f_inv(1.0 - alpha, *df, err_df)));
            }
        }
        o.row(row);
    }
    o.blank();
    o.row(vec![s(tr(ko, "Total")), n(total.0), n(total.1)]);
}

fn regression(doc: &Doc, home: usize, p: &Json, labels: bool, ko: bool) -> Result<Output, String> {
    let (yname, y) = one(doc, home, ptext(p, "input"), labels, ko)?;
    let xs = series(doc, home, ptext(p, "input2"), false, labels, ko)?;
    if xs.is_empty() || xs.iter().any(|x| x.1.len() != y.len()) {
        return Err("invalid: the Y and X ranges need the same number of rows".into());
    }
    let constant = !pbool(p, "zeroConstant");
    let xv: Vec<Vec<f64>> = xs.iter().map(|x| x.1.clone()).collect();
    let fit = least_squares(&y, &xv, constant)?;
    let nobs = y.len() as f64;
    let ss_tot = fit.ss_reg + fit.ss_res;
    let r2 = fit.ss_reg / ss_tot;
    let df_tot = if constant { nobs - 1.0 } else { nobs };
    let adj = 1.0 - (1.0 - r2) * df_tot / fit.df_res;
    let mut o = Output::default();
    o.head(vec![s(tr(ko, "SUMMARY OUTPUT"))]);
    o.blank();
    o.head(vec![s(tr(ko, "Regression Statistics"))]);
    o.row(vec![s(tr(ko, "Multiple R")), n(r2.sqrt())]);
    o.row(vec![s(tr(ko, "R Square")), n(r2)]);
    o.row(vec![s(tr(ko, "Adjusted R Square")), n(adj)]);
    o.row(vec![s(tr(ko, "Standard Error")), n((fit.ss_res / fit.df_res).sqrt())]);
    o.row(vec![s(tr(ko, "Observations")), n(nobs)]);
    o.blank();
    o.head(vec![s(tr(ko, "ANOVA"))]);
    o.head(vec![Value::Empty, s(tr(ko, "df")), s(tr(ko, "SS")), s(tr(ko, "MS")), s(tr(ko, "F")), s(tr(ko, "Significance F"))]);
    let msr = fit.ss_reg / fit.df_reg;
    let mse = fit.ss_res / fit.df_res;
    let f = msr / mse;
    o.row(vec![s(tr(ko, "Regression")), n(fit.df_reg), n(fit.ss_reg), n(msr), n(f), n(1.0 - f_cdf(f, fit.df_reg, fit.df_res))]);
    o.row(vec![s(tr(ko, "Residual")), n(fit.df_res), n(fit.ss_res), n(mse)]);
    o.row(vec![s(tr(ko, "Total")), n(fit.df_reg + fit.df_res), n(ss_tot)]);
    o.blank();
    let level = pnum(p, "confidence", 95.0);
    let levels: Vec<f64> = if (level - 95.0).abs() > 1e-9 && level > 0.0 && level < 100.0 { vec![95.0, level] } else { vec![95.0] };
    let mut head = vec![Value::Empty, s(tr(ko, "Coefficients")), s(tr(ko, "Standard Error")), s(tr(ko, "t Stat")), s(tr(ko, "P-value"))];
    for l in &levels {
        head.push(s(format!("{} {}%", tr(ko, "Lower"), crate::value::num_text(*l))));
        head.push(s(format!("{} {}%", tr(ko, "Upper"), crate::value::num_text(*l))));
    }
    o.head(head);
    let mut names = Vec::new();
    if constant {
        names.push(tr(ko, "Intercept"));
    }
    names.extend(xs.iter().map(|x| x.0.clone()));
    for (i, name) in names.iter().enumerate() {
        let (b, se) = (fit.coef[i], fit.se[i]);
        let t = b / se;
        let mut row = vec![s(name.clone()), n(b), n(se), n(t), n(2.0 * (1.0 - t_cdf(t.abs(), fit.df_res)))];
        for l in &levels {
            let tc = t_inv(1.0 - (1.0 - l / 100.0) / 2.0, fit.df_res);
            row.push(n(b - tc * se));
            row.push(n(b + tc * se));
        }
        o.row(row);
    }
    if !constant {
        // With a zero constant the intercept row shows 0 and #N/A as the spreadsheet program does.
        let r = o.rows.len() - names.len();
        o.rows.insert(r, vec![s(tr(ko, "Intercept")), n(0.0), na(), na(), na(), na(), na()]);
    }
    let residuals = pbool(p, "residuals") || pbool(p, "standardized");
    let resid: Vec<f64> = y.iter().zip(&fit.predicted).map(|(a, b)| a - b).collect();
    if residuals {
        o.blank();
        o.blank();
        o.head(vec![s(tr(ko, "RESIDUAL OUTPUT"))]);
        o.blank();
        let mut head = vec![s(tr(ko, "Observation")), s(format!("{} {yname}", tr(ko, "Predicted"))), s(tr(ko, "Residuals"))];
        let std = pbool(p, "standardized");
        if std {
            head.push(s(tr(ko, "Standard Residuals")));
        }
        o.head(head);
        // Standard residuals: residual / standard deviation of the residuals (n − 1).
        let sd = (resid.iter().map(|v| v * v).sum::<f64>() / (nobs - 1.0)).sqrt();
        for i in 0..y.len() {
            let mut row = vec![n((i + 1) as f64), n(fit.predicted[i]), n(resid[i])];
            if std {
                row.push(n(resid[i] / sd));
            }
            o.row(row);
        }
    }
    if pbool(p, "lineFit") {
        for (xi, (xname, xvals)) in xs.iter().enumerate() {
            o.blank();
            let top = o.head(vec![s(xname.clone()), s(yname.clone()), s(format!("{} {yname}", tr(ko, "Predicted")))]);
            for i in 0..y.len() {
                o.row(vec![n(xvals[i]), n(y[i]), n(fit.predicted[i])]);
            }
            let _ = xi;
            o.charts.push(ChartOut { kind: "scatter", title: format!("{xname} {}", tr(ko, "Line Fit Plot")), r1: top, c1: 0, r2: top + y.len() as u32, c2: 2 });
        }
    }
    Ok(o)
}

fn two_sample(tool: &str, a: &(String, Vec<f64>), b: &(String, Vec<f64>), p: &Json, alpha: f64, labels: bool, ko: bool) -> Result<Output, String> {
    let (x, y) = (&a.1, &b.1);
    if x.len() < 2 || y.len() < 2 {
        return Err("invalid: each variable needs two or more numbers".into());
    }
    let hyp = pnum(p, "difference", 0.0);
    let (n1, n2) = (x.len() as f64, y.len() as f64);
    let mut o = Output::default();
    let title = match tool {
        "tTestPaired" => "t-Test: Paired Two Sample for Means",
        "tTestEqual" => "t-Test: Two-Sample Assuming Equal Variances",
        "tTestUnequal" => "t-Test: Two-Sample Assuming Unequal Variances",
        "zTest" => "z-Test: Two Sample for Means",
        _ => "F-Test Two-Sample for Variances",
    };
    o.head(vec![s(tr(ko, title))]);
    o.blank();
    let (h1, h2) = if labels { (a.0.clone(), b.0.clone()) } else { (tr(ko, "Variable 1"), tr(ko, "Variable 2")) };
    o.head(vec![Value::Empty, s(h1), s(h2)]);
    let pair = |o: &mut Output, l: &str, u: Value, v: Value| {
        o.row(vec![s(tr(ko, l)), u, v]);
    };
    let single = |o: &mut Output, l: &str, u: Value| {
        o.row(vec![s(tr(ko, l)), u]);
    };
    pair(&mut o, "Mean", n(mean(x)), n(mean(y)));
    match tool {
        "zTest" => {
            let v1 = pnum(p, "variance1", f64::NAN);
            let v2 = pnum(p, "variance2", f64::NAN);
            if !(v1 > 0.0 && v2 > 0.0) {
                return Err("invalid: the known variances must be positive".into());
            }
            pair(&mut o, "Known Variance", n(v1), n(v2));
            pair(&mut o, "Observations", n(n1), n(n2));
            single(&mut o, "Hypothesized Mean Difference", n(hyp));
            let z = (mean(x) - mean(y) - hyp) / (v1 / n1 + v2 / n2).sqrt();
            single(&mut o, "z", n(z));
            single(&mut o, "P(Z<=z) one-tail", n(1.0 - norm_cdf(z.abs())));
            single(&mut o, "z Critical one-tail", n(norm_inv(1.0 - alpha)));
            single(&mut o, "P(Z<=z) two-tail", n(2.0 * (1.0 - norm_cdf(z.abs()))));
            single(&mut o, "z Critical two-tail", n(norm_inv(1.0 - alpha / 2.0)));
        }
        "fTest" => {
            pair(&mut o, "Variance", n(var(x)), n(var(y)));
            pair(&mut o, "Observations", n(n1), n(n2));
            let (d1, d2) = (n1 - 1.0, n2 - 1.0);
            pair(&mut o, "df", n(d1), n(d2));
            let f = var(x) / var(y);
            single(&mut o, "F", n(f));
            let (pv, crit) = if f < 1.0 { (f_cdf(f, d1, d2), f_inv(alpha, d1, d2)) } else { (1.0 - f_cdf(f, d1, d2), f_inv(1.0 - alpha, d1, d2)) };
            single(&mut o, "P(F<=f) one-tail", n(pv));
            single(&mut o, "F Critical one-tail", n(crit));
        }
        _ => {
            pair(&mut o, "Variance", n(var(x)), n(var(y)));
            pair(&mut o, "Observations", n(n1), n(n2));
            let (t, df) = match tool {
                "tTestPaired" => {
                    if x.len() != y.len() {
                        return Err("invalid: paired samples need the same number of values".into());
                    }
                    single(&mut o, "Pearson Correlation", n(correl(x, y)));
                    let d: Vec<f64> = x.iter().zip(y).map(|(a, b)| a - b).collect();
                    single(&mut o, "Hypothesized Mean Difference", n(hyp));
                    ((mean(&d) - hyp) / (var(&d) / n1).sqrt(), n1 - 1.0)
                }
                "tTestEqual" => {
                    let pooled = ((n1 - 1.0) * var(x) + (n2 - 1.0) * var(y)) / (n1 + n2 - 2.0);
                    single(&mut o, "Pooled Variance", n(pooled));
                    single(&mut o, "Hypothesized Mean Difference", n(hyp));
                    ((mean(x) - mean(y) - hyp) / (pooled * (1.0 / n1 + 1.0 / n2)).sqrt(), n1 + n2 - 2.0)
                }
                _ => {
                    single(&mut o, "Hypothesized Mean Difference", n(hyp));
                    let (a1, a2) = (var(x) / n1, var(y) / n2);
                    let df = (a1 + a2).powi(2) / (a1 * a1 / (n1 - 1.0) + a2 * a2 / (n2 - 1.0));
                    ((mean(x) - mean(y) - hyp) / (a1 + a2).sqrt(), df.round())
                }
            };
            single(&mut o, "df", n(df));
            single(&mut o, "t Stat", n(t));
            single(&mut o, "P(T<=t) one-tail", n(1.0 - t_cdf(t.abs(), df)));
            single(&mut o, "t Critical one-tail", n(t_inv(1.0 - alpha, df)));
            single(&mut o, "P(T<=t) two-tail", n(2.0 * (1.0 - t_cdf(t.abs(), df))));
            single(&mut o, "t Critical two-tail", n(t_inv(1.0 - alpha / 2.0, df)));
        }
    }
    Ok(o)
}

fn summary_rows(o: &mut Output, ko: bool, groups: &[(String, Vec<f64>)]) {
    o.head(vec![s(tr(ko, "Groups")), s(tr(ko, "Count")), s(tr(ko, "Sum")), s(tr(ko, "Average")), s(tr(ko, "Variance"))]);
    for (name, x) in groups {
        let k = x.len() as f64;
        o.row(vec![s(name.clone()), n(k), n(x.iter().sum()), if k > 0.0 { n(mean(x)) } else { Value::Err(ErrKind::Div0) }, if k > 1.0 { n(var(x)) } else { Value::Err(ErrKind::Div0) }]);
    }
}

fn anova1(groups: &[(String, Vec<f64>)], alpha: f64, ko: bool) -> Result<Output, String> {
    if groups.len() < 2 || groups.iter().any(|g| g.1.is_empty()) {
        return Err("invalid: one-way ANOVA needs two or more groups with values".into());
    }
    let mut o = Output::default();
    o.head(vec![s(tr(ko, "Anova: Single Factor"))]);
    o.blank();
    o.head(vec![s(tr(ko, "SUMMARY"))]);
    summary_rows(&mut o, ko, groups);
    o.blank();
    o.blank();
    o.head(vec![s(tr(ko, "ANOVA"))]);
    let all: Vec<f64> = groups.iter().flat_map(|g| g.1.iter().copied()).collect();
    let gm = mean(&all);
    let ssb: f64 = groups.iter().map(|g| g.1.len() as f64 * (mean(&g.1) - gm).powi(2)).sum();
    let ssw: f64 = groups.iter().map(|g| ss(&g.1)).sum();
    let k = groups.len() as f64;
    let nn = all.len() as f64;
    anova_rows(&mut o, ko, &[("Between Groups", ssb, k - 1.0), ("Within Groups", ssw, nn - k)], (ssb + ssw, nn - 1.0), true, alpha, true);
    Ok(o)
}

fn anova2(doc: &Doc, home: usize, input: &str, labels: bool, alpha: f64, ko: bool) -> Result<Output, String> {
    let g = grid(doc, home, input)?;
    let (r0, c0) = if labels { (1, 1) } else { (0, 0) };
    let h = g.len().saturating_sub(r0);
    let w = g.first().map_or(0, |r| r.len()).saturating_sub(c0);
    if h < 2 || w < 2 {
        return Err("invalid: two-factor ANOVA needs at least two rows and two columns".into());
    }
    let mut m = vec![vec![0.0; w]; h];
    for i in 0..h {
        for j in 0..w {
            m[i][j] = num_of(&g[i + r0][j + c0]).ok_or("invalid: the input range must be filled with numbers")?;
        }
    }
    let rname = |i: usize| if labels { label_text(&g[i + 1][0]) } else { format!("{} {}", tr(ko, "Row"), i + 1) };
    let cname = |j: usize| if labels { label_text(&g[0][j + 1]) } else { format!("{} {}", tr(ko, "Column"), j + 1) };
    let rows: Vec<(String, Vec<f64>)> = (0..h).map(|i| (rname(i), m[i].clone())).collect();
    let cols: Vec<(String, Vec<f64>)> = (0..w).map(|j| (cname(j), m.iter().map(|r| r[j]).collect())).collect();
    let mut o = Output::default();
    o.head(vec![s(tr(ko, "Anova: Two-Factor Without Replication"))]);
    o.blank();
    o.head(vec![s(tr(ko, "SUMMARY")), s(tr(ko, "Count")), s(tr(ko, "Sum")), s(tr(ko, "Average")), s(tr(ko, "Variance"))]);
    for (name, x) in rows.iter().chain([(String::new(), vec![])].iter()).chain(cols.iter()) {
        if x.is_empty() {
            o.blank();
            continue;
        }
        o.row(vec![s(name.clone()), n(x.len() as f64), n(x.iter().sum()), n(mean(x)), n(var(x))]);
    }
    o.blank();
    o.blank();
    o.head(vec![s(tr(ko, "ANOVA"))]);
    let all: Vec<f64> = m.iter().flatten().copied().collect();
    let gm = mean(&all);
    let ssr: f64 = rows.iter().map(|r| w as f64 * (mean(&r.1) - gm).powi(2)).sum();
    let ssc: f64 = cols.iter().map(|c| h as f64 * (mean(&c.1) - gm).powi(2)).sum();
    let sst = ss(&all);
    let sse = sst - ssr - ssc;
    let (dr, dc) = (h as f64 - 1.0, w as f64 - 1.0);
    // Both factors are tested against the error term.
    let mut head = vec![s(tr(ko, "Source of Variation")), s(tr(ko, "SS")), s(tr(ko, "df")), s(tr(ko, "MS")), s(tr(ko, "F")), s(tr(ko, "P-value")), s(tr(ko, "F crit"))];
    o.head(std::mem::take(&mut head));
    let de = dr * dc;
    let mse = sse / de;
    for (lab, ssv, df) in [("Rows", ssr, dr), ("Columns", ssc, dc)] {
        let f = (ssv / df) / mse;
        o.row(vec![s(tr(ko, lab)), n(ssv), n(df), n(ssv / df), n(f), n(1.0 - f_cdf(f, df, de)), n(f_inv(1.0 - alpha, df, de))]);
    }
    o.row(vec![s(tr(ko, "Error")), n(sse), n(de), n(mse)]);
    o.blank();
    o.row(vec![s(tr(ko, "Total")), n(sst), n(all.len() as f64 - 1.0)]);
    Ok(o)
}

fn anova2rep(doc: &Doc, home: usize, input: &str, per: usize, alpha: f64, ko: bool) -> Result<Output, String> {
    // The range includes labels: the first row names the columns, the first column names the samples.
    let g = grid(doc, home, input)?;
    let h = g.len().saturating_sub(1);
    let w = g.first().map_or(0, |r| r.len()).saturating_sub(1);
    if per < 2 || h < per * 2 || h % per != 0 || w < 2 {
        return Err("invalid: each sample needs the same number of rows (two or more), and two or more samples and columns".into());
    }
    let a = h / per;
    let mut m = vec![vec![vec![0.0; per]; w]; a]; // [sample][column][replicate]
    for i in 0..a {
        for j in 0..w {
            for k in 0..per {
                m[i][j][k] = num_of(&g[1 + i * per + k][1 + j]).ok_or("invalid: the input range must be filled with numbers")?;
            }
        }
    }
    let cname = |j: usize| label_text(&g[0][j + 1]);
    let sname = |i: usize| {
        let t = label_text(&g[1 + i * per][0]);
        if t.is_empty() {
            format!("{} {}", tr(ko, "Sample"), i + 1)
        } else {
            t
        }
    };
    let mut o = Output::default();
    o.head(vec![s(tr(ko, "Anova: Two-Factor With Replication"))]);
    o.blank();
    let block = |o: &mut Output, title: String, cells: Vec<Vec<f64>>, total: bool| {
        let mut head = vec![s(title)];
        head.extend((0..w).map(|j| s(cname(j))));
        if total {
            head.push(s(tr(ko, "Total")));
        }
        o.head(head);
        let mut cells = cells;
        if total {
            cells.push(cells.iter().flatten().copied().collect());
        }
        for (lab, f) in [("Count", 0), ("Sum", 1), ("Average", 2), ("Variance", 3)] {
            let mut row = vec![s(tr(ko, lab))];
            for x in &cells {
                row.push(match f {
                    0 => n(x.len() as f64),
                    1 => n(x.iter().sum()),
                    2 => n(mean(x)),
                    _ => n(var(x)),
                });
            }
            o.row(row);
        }
        o.blank();
    };
    o.head(vec![s(tr(ko, "SUMMARY"))]);
    for i in 0..a {
        block(&mut o, sname(i), m[i].clone(), true);
    }
    let col_all: Vec<Vec<f64>> = (0..w).map(|j| (0..a).flat_map(|i| m[i][j].iter().copied()).collect()).collect();
    block(&mut o, tr(ko, "Total"), col_all.clone(), false);
    o.blank();
    o.head(vec![s(tr(ko, "ANOVA"))]);
    let all: Vec<f64> = m.iter().flatten().flatten().copied().collect();
    let gm = mean(&all);
    let rf = per as f64;
    let ss_a: f64 = (0..a).map(|i| rf * w as f64 * (mean(&m[i].concat()) - gm).powi(2)).sum();
    let ss_b: f64 = col_all.iter().map(|c| rf * a as f64 * (mean(c) - gm).powi(2)).sum();
    let mut ss_ab = 0.0;
    let mut ss_w = 0.0;
    for i in 0..a {
        let mi = mean(&m[i].concat());
        for j in 0..w {
            let mij = mean(&m[i][j]);
            ss_ab += rf * (mij - mi - mean(&col_all[j]) + gm).powi(2);
            ss_w += ss(&m[i][j]);
        }
    }
    let (da, db) = (a as f64 - 1.0, w as f64 - 1.0);
    let dw = (a * w) as f64 * (rf - 1.0);
    let msw = ss_w / dw;
    o.head(vec![s(tr(ko, "Source of Variation")), s(tr(ko, "SS")), s(tr(ko, "df")), s(tr(ko, "MS")), s(tr(ko, "F")), s(tr(ko, "P-value")), s(tr(ko, "F crit"))]);
    for (lab, ssv, df) in [("Sample", ss_a, da), ("Columns", ss_b, db), ("Interaction", ss_ab, da * db)] {
        let f = (ssv / df) / msw;
        o.row(vec![s(tr(ko, lab)), n(ssv), n(df), n(ssv / df), n(f), n(1.0 - f_cdf(f, df, dw)), n(f_inv(1.0 - alpha, df, dw))]);
    }
    o.row(vec![s(tr(ko, "Within")), n(ss_w), n(dw), n(msw)]);
    o.blank();
    o.row(vec![s(tr(ko, "Total")), n(ss(&all)), n(all.len() as f64 - 1.0)]);
    Ok(o)
}

fn moving(doc: &Doc, home: usize, p: &Json, labels: bool, ko: bool) -> Result<Output, String> {
    let (_, x) = one(doc, home, ptext(p, "input"), labels, ko)?;
    let k = pnum(p, "interval", 3.0) as usize;
    if k < 2 || k > x.len() {
        return Err("invalid: the interval must be between 2 and the number of values".into());
    }
    let errors = pbool(p, "stdErrors");
    let chart = pbool(p, "chart");
    let mut o = Output::default();
    let mut head = vec![];
    if chart {
        head.push(s(tr(ko, "Actual")));
    }
    head.push(s(tr(ko, "Forecast")));
    if errors {
        head.push(s(tr(ko, "Standard Errors")));
    }
    o.head(head);
    let f: Vec<Option<f64>> = (0..x.len()).map(|i| (i + 1 >= k).then(|| mean(&x[i + 1 - k..=i]))).collect();
    for i in 0..x.len() {
        let mut row = vec![];
        if chart {
            row.push(n(x[i]));
        }
        row.push(f[i].map(n).unwrap_or_else(na));
        if errors {
            // √(Σ (actual − forecast)² / interval) over the last `interval` forecasts.
            row.push(if i + 2 >= 2 * k {
                n(((i + 1 - k)..=i).map(|j| (x[j] - f[j].unwrap_or(0.0)).powi(2)).sum::<f64>().sqrt() / (k as f64).sqrt())
            } else {
                na()
            });
        }
        o.row(row);
    }
    if chart {
        o.charts.push(ChartOut { kind: "line", title: tr(ko, "Moving Average"), r1: 0, c1: 0, r2: x.len() as u32, c2: 1 });
    }
    Ok(o)
}

fn smoothing(doc: &Doc, home: usize, p: &Json, labels: bool, ko: bool) -> Result<Output, String> {
    let (_, x) = one(doc, home, ptext(p, "input"), labels, ko)?;
    let damping = pnum(p, "damping", 0.3);
    if !(0.0..=1.0).contains(&damping) {
        return Err("invalid: the damping factor must be between 0 and 1".into());
    }
    if x.len() < 2 {
        return Err("invalid: there are too few values".into());
    }
    let a = 1.0 - damping;
    let errors = pbool(p, "stdErrors");
    let chart = pbool(p, "chart");
    let mut f: Vec<Option<f64>> = vec![None; x.len()];
    f[1] = Some(x[0]);
    for i in 2..x.len() {
        f[i] = Some(a * x[i - 1] + (1.0 - a) * f[i - 1].unwrap_or(x[0]));
    }
    let mut o = Output::default();
    let mut head = vec![];
    if chart {
        head.push(s(tr(ko, "Actual")));
    }
    head.push(s(tr(ko, "Forecast")));
    if errors {
        head.push(s(tr(ko, "Standard Errors")));
    }
    o.head(head);
    for i in 0..x.len() {
        let mut row = vec![];
        if chart {
            row.push(n(x[i]));
        }
        row.push(f[i].map(n).unwrap_or_else(na));
        if errors {
            row.push(if i >= 3 { n((((i - 2)..=i).map(|j| (x[j] - f[j].unwrap_or(0.0)).powi(2)).sum::<f64>() / 3.0).sqrt()) } else { na() });
        }
        o.row(row);
    }
    if chart {
        o.charts.push(ChartOut { kind: "line", title: tr(ko, "Exponential Smoothing"), r1: 0, c1: 0, r2: x.len() as u32, c2: 1 });
    }
    Ok(o)
}

/// xorshift64* random numbers in [0, 1).
pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }
    pub fn next(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn normal(&mut self) -> f64 {
        let u = self.next().max(1e-300);
        let v = self.next();
        (-2.0 * u.ln()).sqrt() * (2.0 * std::f64::consts::PI * v).cos()
    }
}

fn random(doc: &Doc, home: usize, p: &Json, seed: u64) -> Result<Output, String> {
    let vars = pnum(p, "variables", 1.0).max(1.0) as usize;
    let count = pnum(p, "count", 10.0).max(1.0) as usize;
    if vars * count > 1_000_000 {
        return Err("invalid: too many random numbers".into());
    }
    let user_seed = pnum(p, "seed", 0.0) as u64;
    let mut rng = Rng::new(if user_seed > 0 { user_seed } else { seed });
    let dist = ptext(p, "distribution");
    let p1 = pnum(p, "p1", f64::NAN);
    let p2 = pnum(p, "p2", f64::NAN);
    let mut o = Output::default();
    match dist {
        "patterned" => {
            let (from, to, step) = (pnum(p, "from", 1.0), pnum(p, "to", 10.0), pnum(p, "step", 1.0));
            let (rep_n, rep_s) = (pnum(p, "repeatNumber", 1.0).max(1.0) as usize, pnum(p, "repeatSequence", 1.0).max(1.0) as usize);
            if step <= 0.0 || to < from {
                return Err("invalid: bad pattern".into());
            }
            let mut seq = Vec::new();
            for _ in 0..rep_s {
                let mut v = from;
                while v <= to + 1e-9 * step {
                    for _ in 0..rep_n {
                        seq.push(v);
                    }
                    v += step;
                }
            }
            for v in seq.iter().take(1_000_000 / vars.max(1)) {
                o.row(vec![n(*v); vars]);
            }
        }
        "discrete" => {
            let g = grid(doc, home, ptext(p, "values"))?;
            let pairs: Vec<(Value, f64)> = g.iter().filter_map(|r| Some((r.first()?.clone(), num_of(r.get(1)?)?))).collect();
            let total: f64 = pairs.iter().map(|p| p.1).sum();
            if pairs.is_empty() || (total - 1.0).abs() > 1e-6 || pairs.iter().any(|p| p.1 < 0.0) {
                return Err("invalid: the probabilities must add up to 1".into());
            }
            for _ in 0..count {
                let row = (0..vars)
                    .map(|_| {
                        let u = rng.next();
                        let mut acc = 0.0;
                        for (v, pr) in &pairs {
                            acc += pr;
                            if u < acc {
                                return v.clone();
                            }
                        }
                        pairs[pairs.len() - 1].0.clone()
                    })
                    .collect();
                o.row(row);
            }
        }
        _ => {
            let draw: Box<dyn Fn(&mut Rng) -> f64> = match dist {
                "uniform" | "" => {
                    let (a, b) = (if p1.is_nan() { 0.0 } else { p1 }, if p2.is_nan() { 1.0 } else { p2 });
                    Box::new(move |r| a + (b - a) * r.next())
                }
                "normal" => {
                    let (m, sd) = (if p1.is_nan() { 0.0 } else { p1 }, if p2.is_nan() { 1.0 } else { p2 });
                    Box::new(move |r| m + sd * r.normal())
                }
                "bernoulli" => {
                    let pr = if p1.is_nan() { 0.5 } else { p1 };
                    if !(0.0..=1.0).contains(&pr) {
                        return Err("invalid: p must be between 0 and 1".into());
                    }
                    Box::new(move |r| (r.next() < pr) as u8 as f64)
                }
                "binomial" => {
                    let pr = if p1.is_nan() { 0.5 } else { p1 };
                    let trials = if p2.is_nan() { 10.0 } else { p2 }.max(0.0) as u64;
                    if !(0.0..=1.0).contains(&pr) || trials > 100_000 {
                        return Err("invalid: bad binomial parameters".into());
                    }
                    Box::new(move |r| (0..trials).filter(|_| r.next() < pr).count() as f64)
                }
                "poisson" => {
                    let lambda = if p1.is_nan() { 1.0 } else { p1 };
                    if !(lambda > 0.0 && lambda < 700.0) {
                        return Err("invalid: lambda must be between 0 and 700".into());
                    }
                    Box::new(move |r| {
                        let l = (-lambda).exp();
                        let (mut k, mut pp) = (0.0, 1.0);
                        loop {
                            pp *= r.next();
                            if pp <= l {
                                return k;
                            }
                            k += 1.0;
                        }
                    })
                }
                other => return Err(format!("invalid: unknown distribution {other}")),
            };
            for _ in 0..count {
                let row = (0..vars).map(|_| n(draw(&mut rng))).collect();
                o.row(row);
            }
        }
    }
    Ok(o)
}

fn sampling(doc: &Doc, home: usize, p: &Json, labels: bool, seed: u64, ko: bool) -> Result<Output, String> {
    let cols = series(doc, home, ptext(p, "input"), false, labels, ko)?;
    let x: Vec<f64> = cols.into_iter().flat_map(|c| c.1).collect();
    if x.is_empty() {
        return Err("invalid: the input range has no numbers".into());
    }
    let mut o = Output::default();
    if ptext(p, "method") == "random" {
        let k = pnum(p, "count", 1.0).max(1.0) as usize;
        let user_seed = pnum(p, "seed", 0.0) as u64;
        let mut rng = Rng::new(if user_seed > 0 { user_seed } else { seed });
        for _ in 0..k.min(1_000_000) {
            o.row(vec![n(x[((rng.next() * x.len() as f64) as usize).min(x.len() - 1)])]);
        }
    } else {
        let period = pnum(p, "period", 1.0).max(1.0) as usize;
        for v in x.iter().skip(period - 1).step_by(period) {
            o.row(vec![n(*v)]);
        }
    }
    Ok(o)
}

fn rank(cols: &[(String, Vec<f64>)], ko: bool) -> Result<Output, String> {
    let mut o = Output::default();
    for (ci, (name, x)) in cols.iter().enumerate() {
        let c = (ci * 5) as u32;
        for (j, h) in [tr(ko, "Point"), name.clone(), tr(ko, "Rank"), tr(ko, "Percent")].into_iter().enumerate() {
            o.put(0, c + j as u32, s(h));
            o.bold.push((0, c + j as u32));
        }
        let mut idx: Vec<usize> = (0..x.len()).collect();
        idx.sort_by(|a, b| x[*b].total_cmp(&x[*a]).then(a.cmp(b)));
        let k = x.len();
        for (r, i) in idx.iter().enumerate() {
            let v = x[*i];
            let rank = 1 + x.iter().filter(|w| **w > v).count();
            let below = x.iter().filter(|w| **w < v).count();
            let pct = if k > 1 { ((below as f64 / (k - 1) as f64) * 1000.0).floor() / 1000.0 } else { 1.0 };
            let row = (r + 1) as u32;
            o.put(row, c, n((*i + 1) as f64));
            o.put(row, c + 1, n(v));
            o.put(row, c + 2, n(rank as f64));
            o.put(row, c + 3, n(pct));
            o.formats.push((row, c + 3, "0.00%"));
        }
    }
    Ok(o)
}

/// Parses "a+bi", "a-bj", "bi", "a" into (re, im).
pub fn parse_complex(t: &str) -> Option<(f64, f64)> {
    let t = t.trim();
    if t.is_empty() {
        return None;
    }
    if let Ok(v) = t.parse::<f64>() {
        return Some((v, 0.0));
    }
    let body = t.strip_suffix('i').or_else(|| t.strip_suffix('j'))?;
    // Split at the last sign that is not part of an exponent and not the first char.
    let bytes = body.as_bytes();
    let mut split = None;
    for i in (1..bytes.len()).rev() {
        if (bytes[i] == b'+' || bytes[i] == b'-') && !matches!(bytes[i - 1], b'e' | b'E') {
            split = Some(i);
            break;
        }
    }
    let im = |s: &str| -> Option<f64> {
        match s {
            "" | "+" => Some(1.0),
            "-" => Some(-1.0),
            s => s.parse().ok(),
        }
    };
    match split {
        Some(i) => Some((body[..i].parse().ok()?, im(&body[i..])?)),
        None => Some((0.0, im(body)?)),
    }
}

/// Formats a complex number like the spreadsheet program's COMPLEX function.
pub fn complex_text(re: f64, im: f64) -> String {
    let clean = |v: f64| if v.abs() < 1e-12 { 0.0 } else { v };
    let (re, im) = (clean(re), clean(im));
    let num = |v: f64| crate::value::num_text(v);
    if im == 0.0 {
        return num(re);
    }
    let imt = if im == 1.0 {
        "i".to_string()
    } else if im == -1.0 {
        "-i".to_string()
    } else {
        format!("{}i", num(im))
    };
    if re == 0.0 {
        imt
    } else if im > 0.0 {
        format!("{}+{imt}", num(re))
    } else {
        format!("{}{imt}", num(re))
    }
}

/// In-place iterative radix-2 FFT.
pub fn fft(a: &mut [(f64, f64)], inverse: bool) {
    let n = a.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            a.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = 2.0 * std::f64::consts::PI / len as f64 * if inverse { 1.0 } else { -1.0 };
        for i in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (wr, wi) = ((ang * k as f64).cos(), (ang * k as f64).sin());
                let (ur, ui) = a[i + k];
                let (xr, xi) = a[i + k + len / 2];
                let (vr, vi) = (xr * wr - xi * wi, xr * wi + xi * wr);
                a[i + k] = (ur + vr, ui + vi);
                a[i + k + len / 2] = (ur - vr, ui - vi);
            }
        }
        len <<= 1;
    }
    if inverse {
        for v in a.iter_mut() {
            *v = (v.0 / n as f64, v.1 / n as f64);
        }
    }
}

fn fourier(doc: &Doc, home: usize, input: &str, labels: bool, inverse: bool) -> Result<Output, String> {
    let g = grid(doc, home, input)?;
    let mut vals: Vec<&Value> = if g.len() == 1 { g[0].iter().collect() } else { g.iter().map(|r| &r[0]).collect() };
    let mut o = Output::default();
    if labels && !vals.is_empty() {
        let h = vals.remove(0);
        o.head(vec![s(label_text(h))]);
    }
    let mut a = Vec::with_capacity(vals.len());
    for v in vals {
        let c = match v {
            Value::Num(x) => (*x, 0.0),
            Value::Str(t) => parse_complex(t).ok_or("invalid: the input range must hold numbers or complex numbers")?,
            Value::Empty => continue,
            _ => return Err("invalid: the input range must hold numbers or complex numbers".into()),
        };
        a.push(c);
    }
    let k = a.len();
    if k < 2 || !k.is_power_of_two() || k > 4096 {
        return Err("invalid: Fourier analysis needs 2, 4, 8, … up to 4096 values".into());
    }
    fft(&mut a, inverse);
    for (re, im) in a {
        o.row(vec![s(complex_text(re, im))]);
    }
    Ok(o)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbook::Workbook;
    use serde_json::json;

    fn book(rows: &[&[&str]]) -> Workbook {
        let mut wb = Workbook::new("en");
        for (r, row) in rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                if !v.is_empty() {
                    wb.set_input(0, r as u32, c as u32, v).unwrap();
                }
            }
        }
        wb
    }
    fn find(o: &Output, label: &str) -> Vec<Value> {
        o.rows.iter().find(|r| matches!(r.first(), Some(Value::Str(t)) if t == label)).cloned().unwrap_or_else(|| panic!("no row {label}: {:?}", o.rows))
    }
    fn num(v: &Value) -> f64 {
        match v {
            Value::Num(x) => *x,
            other => panic!("not a number: {other:?}"),
        }
    }
    fn close(a: f64, b: f64, tol: f64) {
        assert!((a - b).abs() <= tol * (1.0 + b.abs()), "{a} != {b}");
    }

    #[test]
    fn distributions_match_reference_values() {
        close(t_cdf(2.0, 10.0), 0.963_305_982_614_14, 1e-10);
        close(f_cdf(3.0, 2.0, 10.0), 1.0 - 1.6f64.powi(-5), 1e-10);
        close(norm_cdf(1.96), 0.975_002_104_851_78, 1e-12);
        close(norm_cdf(-4.0), 3.167_124_183_311_99e-5, 1e-9);
        close(t_inv(0.975, 10.0), 2.228_138_851_986_52, 1e-9);
        close(f_inv(0.95, 2.0, 12.0), 6.0 * (0.05f64.powf(-1.0 / 6.0) - 1.0), 1e-9);
        close(norm_inv(0.95), 1.644_853_626_951_47, 1e-10);
    }

    #[test]
    fn descriptive_statistics() {
        let wb = book(&[&["2"], &["4"], &["4"], &["4"], &["5"], &["5"], &["7"], &["9"]]);
        let o = run(&wb.doc, 0, "descriptive", &json!({"input": "A1:A8", "confidence": 95, "kthLargest": 2}), false, 1).unwrap();
        let v = |l: &str| num(&find(&o, l)[1]);
        close(v("Mean"), 5.0, 1e-12);
        close(v("Median"), 4.5, 1e-12);
        close(v("Mode"), 4.0, 1e-12);
        close(v("Sample Variance"), 32.0 / 7.0, 1e-12);
        close(v("Kurtosis"), 0.940_625, 1e-6);
        close(v("Skewness"), 0.818_487_553_357, 1e-9);
        close(v("Largest(2)"), 7.0, 1e-12);
        // t(0.975, 7) · s/√n
        close(v("Confidence Level(95.0%)"), 2.364_624_252 * (32.0f64 / 7.0 / 8.0).sqrt(), 1e-8);
    }

    #[test]
    fn regression_matches_known_values() {
        // y = 1 + 2x with known residuals; the reference values come from the textbook formulas.
        let wb = book(&[&["y", "x"], &["3.1", "1"], &["4.9", "2"], &["7.2", "3"], &["8.8", "4"], &["11.1", "5"]]);
        let o = run(&wb.doc, 0, "regression", &json!({"input": "A1:A6", "input2": "B1:B6", "labels": true, "residuals": true, "lineFit": true}), false, 1).unwrap();
        let x = [1.0, 2.0, 3.0, 4.0, 5.0];
        let y = [3.1, 4.9, 7.2, 8.8, 11.1];
        let (mx, my) = (3.0, y.iter().sum::<f64>() / 5.0);
        let sxy: f64 = x.iter().zip(&y).map(|(a, b)| (a - mx) * (b - my)).sum();
        let slope = sxy / 10.0;
        let icpt = my - slope * mx;
        close(num(&find(&o, "Intercept")[1]), icpt, 1e-10);
        close(num(&find(&o, "x")[1]), slope, 1e-10);
        let sse: f64 = x.iter().zip(&y).map(|(a, b)| (b - icpt - slope * a).powi(2)).sum();
        let sst: f64 = y.iter().map(|b| (b - my).powi(2)).sum();
        close(num(&find(&o, "R Square")[1]), 1.0 - sse / sst, 1e-10);
        close(num(&find(&o, "Standard Error")[1]), (sse / 3.0).sqrt(), 1e-10);
        let se_slope = (sse / 3.0 / 10.0).sqrt();
        close(num(&find(&o, "x")[2]), se_slope, 1e-10);
        close(num(&find(&o, "x")[3]), slope / se_slope, 1e-9);
        let anova = find(&o, "Regression");
        close(num(&anova[1]), 1.0, 0.0);
        close(num(&anova[2]), sst - sse, 1e-10);
        assert_eq!(o.charts.len(), 1);
        // Longley-like check with two X variables: an exact plane y = 2 + 3a − b plus noise-free data gives R² = 1.
        let wb = book(&[&["4", "1", "1"], &["9", "2", "-1"], &["9", "3", "2"], &["13", "4", "1"], &["14", "5", "3"]]);
        let o = run(&wb.doc, 0, "regression", &json!({"input": "A1:A5", "input2": "B1:C5"}), false, 1).unwrap();
        close(num(&find(&o, "Intercept")[1]), 2.0, 1e-9);
        close(num(&find(&o, "Column 1")[1]), 3.0, 1e-9);
        close(num(&find(&o, "Column 2")[1]), -1.0, 1e-9);
        close(num(&find(&o, "R Square")[1]), 1.0, 1e-12);
    }

    #[test]
    fn t_tests_and_anova() {
        let wb = book(&[&["10", "12"], &["12", "14"], &["11", "15"], &["14", "18"], &["13", "16"]]);
        let o = run(&wb.doc, 0, "tTestPaired", &json!({"input": "A1:A5", "input2": "B1:B5"}), false, 1).unwrap();
        // d = −2,−2,−4,−4,−3 → mean −3, sd √1 → t = −3/(1/√5)
        close(num(&find(&o, "t Stat")[1]), -3.0 * 5f64.sqrt(), 1e-10);
        close(num(&find(&o, "df")[1]), 4.0, 0.0);
        let o = run(&wb.doc, 0, "tTestEqual", &json!({"input": "A1:A5", "input2": "B1:B5"}), false, 1).unwrap();
        // means 12, 15; variances 2.5, 5 → pooled 3.75; t = −3/√(3.75·0.4)
        close(num(&find(&o, "Pooled Variance")[1]), 3.75, 1e-12);
        close(num(&find(&o, "t Stat")[1]), -3.0 / 1.5f64.sqrt(), 1e-10);
        close(num(&find(&o, "P(T<=t) two-tail")[1]), 2.0 * (1.0 - t_cdf(3.0 / 1.5f64.sqrt(), 8.0)), 1e-12);
        let o = run(&wb.doc, 0, "tTestUnequal", &json!({"input": "A1:A5", "input2": "B1:B5"}), false, 1).unwrap();
        close(num(&find(&o, "df")[1]), 7.0, 0.0);
        let o = run(&wb.doc, 0, "fTest", &json!({"input": "A1:A5", "input2": "B1:B5"}), false, 1).unwrap();
        close(num(&find(&o, "F")[1]), 0.5, 1e-12);
        let o = run(&wb.doc, 0, "zTest", &json!({"input": "A1:A5", "input2": "B1:B5", "variance1": 2.5, "variance2": 5}), false, 1).unwrap();
        close(num(&find(&o, "z")[1]), -3.0 / 1.5f64.sqrt(), 1e-10);
        // One-way ANOVA: groups (A, B) → SSB = 5·(1.5² + 1.5²) = 22.5, SSW = 4·2.5 + 4·5 = 30.
        let o = run(&wb.doc, 0, "anova1", &json!({"input": "A1:B5"}), false, 1).unwrap();
        let b = find(&o, "Between Groups");
        close(num(&b[1]), 22.5, 1e-10);
        close(num(&b[4]), 22.5 / (30.0 / 8.0), 1e-10);
        close(num(&b[6]), f_inv(0.95, 1.0, 8.0), 1e-10);
        close(num(&find(&o, "Within Groups")[1]), 30.0, 1e-10);
        // Two-factor without replication on the same table.
        let o = run(&wb.doc, 0, "anova2", &json!({"input": "A1:B5"}), false, 1).unwrap();
        let rows = find(&o, "Rows");
        let cols = find(&o, "Columns");
        let err = find(&o, "Error");
        close(num(&cols[1]), 22.5, 1e-10);
        close(num(&rows[1]) + num(&cols[1]) + num(&err[1]), 52.5, 1e-10);
        close(num(&find(&o, "Total")[2]), 9.0, 0.0);
    }

    #[test]
    fn anova_with_replication() {
        // Two samples × two columns, two replicates each.
        let wb = book(&[&["", "B1", "B2"], &["A1", "1", "3"], &["", "2", "4"], &["A2", "5", "9"], &["", "6", "10"]]);
        let o = run(&wb.doc, 0, "anova2rep", &json!({"input": "A1:C5", "rows": 2}), false, 1).unwrap();
        // cell means 1.5, 3.5, 5.5, 9.5; grand 5; A means 2.5, 7.5; B means 3.5, 6.5
        close(num(&find(&o, "Sample")[1]), 4.0 * (6.25 + 6.25), 1e-10);
        close(num(&find(&o, "Columns")[1]), 4.0 * (2.25 + 2.25), 1e-10);
        // interaction: 2·Σ(mij − mi − mj + g)² = 2·4·0.5² = 2
        close(num(&find(&o, "Interaction")[1]), 2.0, 1e-10);
        close(num(&find(&o, "Within")[1]), 2.0, 1e-10);
    }

    #[test]
    fn histogram_moving_average_smoothing_rank() {
        let wb = book(&[&["1", "2"], &["2", "4"], &["2", ""], &["3", ""], &["5", ""], &["8", ""]]);
        let o = run(&wb.doc, 0, "histogram", &json!({"input": "A1:A6", "bins": "B1:B2", "cumulative": true, "pareto": true, "chart": true}), false, 1).unwrap();
        assert_eq!(o.rows[1][1], Value::Num(3.0)); // ≤ 2
        assert_eq!(o.rows[2][1], Value::Num(1.0)); // ≤ 4
        assert_eq!(o.rows[3][1], Value::Num(2.0)); // More
        close(num(&o.rows[2][2]), 4.0 / 6.0, 1e-12);
        assert_eq!(o.rows[1][4], Value::Num(2.0)); // pareto: bin 2 first
        assert_eq!(o.charts.len(), 1);
        let o = run(&wb.doc, 0, "movingAverage", &json!({"input": "A1:A6", "interval": 2, "stdErrors": true}), false, 1).unwrap();
        assert_eq!(o.rows[1][0], na());
        close(num(&o.rows[2][0]), 1.5, 1e-12);
        close(num(&o.rows[6][0]), 6.5, 1e-12);
        assert_eq!(o.rows[2][1], na());
        close(num(&o.rows[3][1]), ((0.25f64 + 0.0) / 2.0).sqrt(), 1e-12);
        let o = run(&wb.doc, 0, "smoothing", &json!({"input": "A1:A6", "damping": 0.5}), false, 1).unwrap();
        assert_eq!(o.rows[1][0], na());
        close(num(&o.rows[2][0]), 1.0, 1e-12);
        close(num(&o.rows[3][0]), 1.5, 1e-12);
        close(num(&o.rows[4][0]), 1.75, 1e-12);
        let o = run(&wb.doc, 0, "rank", &json!({"input": "A1:A6"}), false, 1).unwrap();
        assert_eq!(o.rows[1][1], Value::Num(8.0));
        assert_eq!(o.rows[1][2], Value::Num(1.0));
        assert_eq!(o.rows[1][3], Value::Num(1.0));
        // the two 2s share rank 4 and percent 0.2
        assert_eq!(o.rows[4][2], Value::Num(4.0));
        close(num(&o.rows[4][3]), 0.2, 1e-12);
        let o = run(&wb.doc, 0, "correlation", &json!({"input": "A1:A6"}), false, 1).unwrap();
        close(num(&o.rows[1][1]), 1.0, 1e-12);
    }

    #[test]
    fn random_sampling_and_fourier() {
        let wb = book(&[&["1"], &["2"], &["3"], &["4"], &["5"], &["6"], &["7"], &["8"]]);
        let a = run(&wb.doc, 0, "random", &json!({"variables": 2, "count": 50, "distribution": "uniform", "p1": 5, "p2": 6, "seed": 42}), false, 1).unwrap();
        let b = run(&wb.doc, 0, "random", &json!({"variables": 2, "count": 50, "distribution": "uniform", "p1": 5, "p2": 6, "seed": 42}), false, 99).unwrap();
        assert_eq!(a.rows, b.rows);
        assert!(a.rows.iter().flatten().all(|v| (5.0..6.0).contains(&num(v))));
        let nrm = run(&wb.doc, 0, "random", &json!({"count": 4000, "distribution": "normal", "p1": 10, "p2": 2, "seed": 7}), false, 1).unwrap();
        let xs: Vec<f64> = nrm.rows.iter().map(|r| num(&r[0])).collect();
        assert!((mean(&xs) - 10.0).abs() < 0.15 && (var(&xs).sqrt() - 2.0).abs() < 0.15);
        let poi = run(&wb.doc, 0, "random", &json!({"count": 4000, "distribution": "poisson", "p1": 3, "seed": 7}), false, 1).unwrap();
        let xs: Vec<f64> = poi.rows.iter().map(|r| num(&r[0])).collect();
        assert!((mean(&xs) - 3.0).abs() < 0.15);
        let pat = run(&wb.doc, 0, "random", &json!({"distribution": "patterned", "from": 1, "to": 3, "step": 1, "repeatNumber": 2, "repeatSequence": 2}), false, 1).unwrap();
        let xs: Vec<f64> = pat.rows.iter().map(|r| num(&r[0])).collect();
        assert_eq!(xs, vec![1.0, 1.0, 2.0, 2.0, 3.0, 3.0, 1.0, 1.0, 2.0, 2.0, 3.0, 3.0]);
        let per = run(&wb.doc, 0, "sampling", &json!({"input": "A1:A8", "method": "periodic", "period": 3}), false, 1).unwrap();
        assert_eq!(per.rows, vec![vec![Value::Num(3.0)], vec![Value::Num(6.0)]]);
        let rnd = run(&wb.doc, 0, "sampling", &json!({"input": "A1:A8", "method": "random", "count": 5}), false, 3).unwrap();
        assert_eq!(rnd.rows.len(), 5);
        // FFT of 1..8: X0 = 36, X4 = −4.
        let f = run(&wb.doc, 0, "fourier", &json!({"input": "A1:A8"}), false, 1).unwrap();
        assert_eq!(f.rows[0][0], Value::Str("36".into()));
        assert_eq!(f.rows[4][0], Value::Str("-4".into()));
        assert_eq!(f.rows[2][0], Value::Str("-4+4i".into()));
        // The inverse transform restores the input.
        let mut a: Vec<(f64, f64)> = (1..=8).map(|v| (v as f64, 0.0)).collect();
        fft(&mut a, false);
        fft(&mut a, true);
        assert!(a.iter().enumerate().all(|(i, v)| (v.0 - (i + 1) as f64).abs() < 1e-12 && v.1.abs() < 1e-12));
        assert_eq!(parse_complex("3-4i"), Some((3.0, -4.0)));
        assert_eq!(parse_complex("-i"), Some((0.0, -1.0)));
        assert_eq!(parse_complex("1e-3+2j"), Some((0.001, 2.0)));
        assert_eq!(complex_text(1.0, -1.0), "1-i");
        assert!(run(&wb.doc, 0, "fourier", &json!({"input": "A1:A6"}), false, 1).is_err());
    }
}
