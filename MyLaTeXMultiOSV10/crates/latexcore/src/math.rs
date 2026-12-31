//! Formulas as MathML, for showing them while they are written.
use pulldown_latex::{config::{DisplayMode, RenderConfig}, mathml::push_mathml, Parser, Storage};

/// The first formula that cannot be read says why.
pub fn mathml(tex: &str, block: bool) -> Result<String, String> {
    let s = Storage::new();
    // Labels and numbers belong to the document, not to the picture of the formula.
    let tex = strip(tex);
    let bad = Parser::new(&tex, &s).find_map(|e| e.err().map(|e| e.to_string()));
    if let Some(e) = bad { return Err(e.lines().next().unwrap_or("the formula cannot be read").trim().trim_start_matches("error: ").into()) }
    let mut out = String::new();
    let conf = RenderConfig { display_mode: if block { DisplayMode::Block } else { DisplayMode::Inline }, ..RenderConfig::default() };
    push_mathml(&mut out, Parser::new(&tex, &s), conf).map_err(|e| e.to_string())?;
    Ok(out.replace('µ', "μ"))
}
fn strip(s: &str) -> String {
    let mut s = s.to_string();
    while let Some(a) = s.find("\\label{") { let z = s[a..].find('}').map_or(s.len(), |n| a + n + 1); s.replace_range(a..z, "") }
    for w in ["\\nonumber", "\\notag"] { s = s.replace(w, "") }
    s.trim().into()
}
#[cfg(test)]
mod tests {
    #[test]
    fn formulas_become_mathml() {
        let m = super::mathml("\\frac{a}{b} + \\sum_{i=1}^n x_i \\label{eq:1}", true).unwrap();
        assert!(m.contains("<mfrac") && m.contains("∑"), "{m}");
        assert!(super::mathml("\\begin{align} a &= b \\\\ c &= d \\end{align}", true).is_ok());
        assert!(super::mathml("\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}", true).is_ok());
        assert!(super::mathml("\\frac{a", true).is_err());
    }
}
