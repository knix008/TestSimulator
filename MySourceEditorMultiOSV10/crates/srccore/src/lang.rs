//! The languages the editor knows: an id (the same ids as src/editor/languages.js), a name, file extensions and
//! file names, and how to read the source (comments, strings, identifiers) and find its symbols (the family).

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Family {
    /// Braces and semicolons: C, C++, C#, Java, JavaScript, TypeScript, Go, Rust, PHP, Kotlin, Swift, Scala, Dart …
    CLike,
    /// Indentation: Python (also Nim-like).
    Indent,
    /// `def … end` and friends: Ruby, Lua, Elixir, Julia, MATLAB, Pascal, Visual Basic, Fortran, Verilog, VHDL.
    Keyword,
    Shell,
    Sql,
    Asm,
    Markup,
    Css,
    Data,
    Markdown,
    Make,
    Plain,
}

#[derive(Clone, Copy, Debug)]
pub struct Syntax {
    /// Line comments.
    pub line: &'static [&'static str],
    /// Block comments (open, close).
    pub block: &'static [(&'static str, &'static str)],
    /// String quote characters.
    pub quotes: &'static [u8],
    /// Python-style triple-quoted strings.
    pub triple: bool,
    /// `#` at the start of a line is a preprocessor line (C, C++, C#, Objective-C).
    pub preproc: bool,
    /// `$` belongs to identifiers (JavaScript, PHP, shell).
    pub dollar: bool,
    /// Keywords are case-insensitive (SQL, Pascal, Visual Basic, Fortran, VHDL, batch).
    pub nocase: bool,
    /// Rust: `'a` is a lifetime, `r#"…"#` a raw string.
    pub rust: bool,
    /// `-` belongs to identifiers (CSS, Lisp-like names).
    pub dash: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Language {
    pub id: &'static str,
    pub name: &'static str,
    pub exts: &'static [&'static str],
    pub files: &'static [&'static str],
    pub family: Family,
    pub syntax: Syntax,
}

const fn syn(line: &'static [&'static str], block: &'static [(&'static str, &'static str)], quotes: &'static [u8]) -> Syntax {
    Syntax { line, block, quotes, triple: false, preproc: false, dollar: false, nocase: false, rust: false, dash: false }
}

const C_SYN: Syntax = Syntax { preproc: true, ..syn(&["//"], &[("/*", "*/")], b"\"'") };
const JAVA_SYN: Syntax = syn(&["//"], &[("/*", "*/")], b"\"'");
const JS_SYN: Syntax = Syntax { dollar: true, ..syn(&["//"], &[("/*", "*/")], b"\"'`") };
const GO_SYN: Syntax = syn(&["//"], &[("/*", "*/")], b"\"'`");
const RUST_SYN: Syntax = Syntax { rust: true, ..syn(&["//"], &[("/*", "*/")], b"\"'") };
const PHP_SYN: Syntax = Syntax { dollar: true, ..syn(&["//", "#"], &[("/*", "*/")], b"\"'`") };
const HASH_SYN: Syntax = syn(&["#"], &[], b"\"'");
const PY_SYN: Syntax = Syntax { triple: true, ..syn(&["#"], &[], b"\"'") };
const SH_SYN: Syntax = Syntax { dollar: true, ..syn(&["#"], &[], b"\"'`") };
const SQL_SYN: Syntax = Syntax { nocase: true, ..syn(&["--", "#"], &[("/*", "*/")], b"\"'`") };
const PAS_SYN: Syntax = Syntax { nocase: true, ..syn(&["//"], &[("{", "}"), ("(*", "*)")], b"'") };
const VB_SYN: Syntax = Syntax { nocase: true, ..syn(&["'", "REM "], &[], b"\"") };
const XML_SYN: Syntax = syn(&[], &[("<!--", "-->")], b"\"'");
const CSS_SYN: Syntax = Syntax { dash: true, ..syn(&[], &[("/*", "*/")], b"\"'") };
const SCSS_SYN: Syntax = Syntax { dash: true, ..syn(&["//"], &[("/*", "*/")], b"\"'") };
const NONE_SYN: Syntax = syn(&[], &[], b"");

pub static LANGUAGES: &[Language] = &[
    Language { id: "c", name: "C", exts: &["c", "h", "i"], files: &[], family: Family::CLike, syntax: C_SYN },
    Language { id: "cpp", name: "C++", exts: &["cpp", "cc", "cxx", "c++", "hpp", "hh", "hxx", "h++", "inl", "ipp", "tpp", "ino", "cu", "cuh"], files: &[], family: Family::CLike, syntax: C_SYN },
    Language { id: "objc", name: "Objective-C", exts: &["m", "mm"], files: &[], family: Family::CLike, syntax: C_SYN },
    Language { id: "csharp", name: "C#", exts: &["cs", "csx"], files: &[], family: Family::CLike, syntax: C_SYN },
    Language { id: "java", name: "Java", exts: &["java", "jav"], files: &[], family: Family::CLike, syntax: JAVA_SYN },
    Language { id: "kotlin", name: "Kotlin", exts: &["kt", "kts"], files: &[], family: Family::CLike, syntax: JAVA_SYN },
    Language { id: "scala", name: "Scala", exts: &["scala", "sc", "sbt"], files: &[], family: Family::CLike, syntax: JAVA_SYN },
    Language { id: "groovy", name: "Groovy", exts: &["groovy", "gvy", "gradle"], files: &["Jenkinsfile"], family: Family::CLike, syntax: JS_SYN },
    Language { id: "dart", name: "Dart", exts: &["dart"], files: &[], family: Family::CLike, syntax: JS_SYN },
    Language { id: "swift", name: "Swift", exts: &["swift"], files: &[], family: Family::CLike, syntax: JAVA_SYN },
    Language { id: "javascript", name: "JavaScript", exts: &["js", "mjs", "cjs", "jsx"], files: &[], family: Family::CLike, syntax: JS_SYN },
    Language { id: "typescript", name: "TypeScript", exts: &["ts", "mts", "cts", "tsx"], files: &[], family: Family::CLike, syntax: JS_SYN },
    Language { id: "go", name: "Go", exts: &["go"], files: &[], family: Family::CLike, syntax: GO_SYN },
    Language { id: "rust", name: "Rust", exts: &["rs"], files: &[], family: Family::CLike, syntax: RUST_SYN },
    Language { id: "php", name: "PHP", exts: &["php", "php3", "php4", "php5", "phtml", "inc"], files: &[], family: Family::CLike, syntax: PHP_SYN },
    Language { id: "python", name: "Python", exts: &["py", "pyw", "pyi", "pyx", "wsgi"], files: &["SConstruct", "SConscript"], family: Family::Indent, syntax: PY_SYN },
    Language { id: "ruby", name: "Ruby", exts: &["rb", "rbw", "rake", "gemspec", "ru"], files: &["Rakefile", "Gemfile", "Podfile"], family: Family::Keyword, syntax: HASH_SYN },
    Language { id: "lua", name: "Lua", exts: &["lua"], files: &[], family: Family::Keyword, syntax: syn(&["--"], &[("--[[", "]]")], b"\"'") },
    Language { id: "perl", name: "Perl", exts: &["pl", "pm", "t", "pod"], files: &[], family: Family::Keyword, syntax: Syntax { dollar: true, ..HASH_SYN } },
    Language { id: "julia", name: "Julia", exts: &["jl"], files: &[], family: Family::Keyword, syntax: Syntax { triple: true, ..syn(&["#"], &[("#=", "=#")], b"\"") } },
    Language { id: "elixir", name: "Elixir", exts: &["ex", "exs"], files: &[], family: Family::Keyword, syntax: Syntax { triple: true, ..HASH_SYN } },
    Language { id: "r", name: "R", exts: &["r", "rmd"], files: &[], family: Family::Keyword, syntax: HASH_SYN },
    Language { id: "matlab", name: "MATLAB/Octave", exts: &["mat", "oct"], files: &[], family: Family::Keyword, syntax: syn(&["%", "#"], &[("%{", "%}")], b"\"'") },
    Language { id: "pascal", name: "Pascal/Delphi", exts: &["pas", "pp", "dpr", "dpk", "lpr"], files: &[], family: Family::Keyword, syntax: PAS_SYN },
    Language { id: "vb", name: "Visual Basic", exts: &["vb", "bas", "cls", "frm", "vbs", "vba"], files: &[], family: Family::Keyword, syntax: VB_SYN },
    Language { id: "fortran", name: "Fortran", exts: &["f", "for", "f77", "f90", "f95", "f03", "f08"], files: &[], family: Family::Keyword, syntax: Syntax { nocase: true, ..syn(&["!"], &[], b"\"'") } },
    Language { id: "verilog", name: "Verilog/SystemVerilog", exts: &["v", "vh", "sv", "svh"], files: &[], family: Family::Keyword, syntax: Syntax { preproc: false, ..JAVA_SYN } },
    Language { id: "vhdl", name: "VHDL", exts: &["vhd", "vhdl"], files: &[], family: Family::Keyword, syntax: Syntax { nocase: true, ..syn(&["--"], &[], b"\"") } },
    Language { id: "haskell", name: "Haskell", exts: &["hs", "lhs"], files: &[], family: Family::Keyword, syntax: syn(&["--"], &[("{-", "-}")], b"\"") },
    Language { id: "erlang", name: "Erlang", exts: &["erl", "hrl"], files: &[], family: Family::Keyword, syntax: syn(&["%"], &[], b"\"") },
    Language { id: "shell", name: "Shell (bash)", exts: &["sh", "bash", "zsh", "ksh", "fish", "command"], files: &[".bashrc", ".bash_profile", ".zshrc", ".profile"], family: Family::Shell, syntax: SH_SYN },
    Language { id: "powershell", name: "PowerShell", exts: &["ps1", "psm1", "psd1"], files: &[], family: Family::Shell, syntax: Syntax { dollar: true, nocase: true, ..syn(&["#"], &[("<#", "#>")], b"\"'") } },
    Language { id: "batch", name: "Batch", exts: &["bat", "cmd", "nt"], files: &[], family: Family::Shell, syntax: Syntax { nocase: true, ..syn(&["REM ", "::", "rem "], &[], b"\"") } },
    Language { id: "sql", name: "SQL", exts: &["sql", "ddl", "dml", "pls", "plsql", "psql"], files: &[], family: Family::Sql, syntax: SQL_SYN },
    Language { id: "asm", name: "Assembly", exts: &["asm", "s", "inc86", "nasm", "a51", "a"], files: &[], family: Family::Asm, syntax: syn(&[";", "#", "//"], &[("/*", "*/")], b"\"'") },
    Language { id: "html", name: "HTML", exts: &["html", "htm", "xhtml", "shtml", "vue", "svelte"], files: &[], family: Family::Markup, syntax: XML_SYN },
    Language { id: "xml", name: "XML", exts: &["xml", "xsd", "xsl", "xslt", "svg", "plist", "csproj", "vcxproj", "props", "targets", "resx", "xaml", "wsdl", "pom", "rss", "atom", "kml", "gpx", "config"], files: &[], family: Family::Markup, syntax: XML_SYN },
    Language { id: "css", name: "CSS", exts: &["css"], files: &[], family: Family::Css, syntax: CSS_SYN },
    Language { id: "scss", name: "SCSS/Sass", exts: &["scss", "sass"], files: &[], family: Family::Css, syntax: SCSS_SYN },
    Language { id: "less", name: "Less", exts: &["less"], files: &[], family: Family::Css, syntax: SCSS_SYN },
    Language { id: "json", name: "JSON", exts: &["json", "jsonc", "json5", "geojson", "webmanifest", "har", "ipynb"], files: &[".babelrc", ".eslintrc", ".prettierrc"], family: Family::Data, syntax: syn(&["//"], &[("/*", "*/")], b"\"") },
    Language { id: "yaml", name: "YAML", exts: &["yaml", "yml"], files: &[".clang-format", ".clang-tidy"], family: Family::Data, syntax: HASH_SYN },
    Language { id: "toml", name: "TOML", exts: &["toml"], files: &["Cargo.lock", "Pipfile"], family: Family::Data, syntax: HASH_SYN },
    Language { id: "ini", name: "INI/Properties", exts: &["ini", "cfg", "conf", "properties", "prefs", "reg", "inf", "desktop", "editorconfig", "gitconfig", "env"], files: &[".gitconfig", ".editorconfig", ".npmrc"], family: Family::Data, syntax: syn(&[";", "#"], &[], b"\"") },
    Language { id: "markdown", name: "Markdown", exts: &["md", "markdown", "mdown", "mkd", "mdx"], files: &[], family: Family::Markdown, syntax: NONE_SYN },
    Language { id: "makefile", name: "Makefile", exts: &["mk", "mak", "make"], files: &["Makefile", "makefile", "GNUmakefile", "Kbuild"], family: Family::Make, syntax: HASH_SYN },
    Language { id: "cmake", name: "CMake", exts: &["cmake"], files: &["CMakeLists.txt"], family: Family::Make, syntax: syn(&["#"], &[], b"\"") },
    Language { id: "dockerfile", name: "Dockerfile", exts: &["dockerfile", "containerfile"], files: &["Dockerfile", "Containerfile"], family: Family::Make, syntax: HASH_SYN },
    Language { id: "diff", name: "Diff/Patch", exts: &["diff", "patch", "rej"], files: &[], family: Family::Plain, syntax: NONE_SYN },
    Language { id: "plaintext", name: "Text", exts: &["txt", "text", "log", "csv", "tsv", "nfo", "readme"], files: &["README", "LICENSE", "COPYING", "AUTHORS", "CHANGELOG"], family: Family::Plain, syntax: NONE_SYN },
];

pub fn by_id(id: &str) -> Option<&'static Language> {
    LANGUAGES.iter().find(|l| l.id == id)
}

pub fn plain() -> &'static Language {
    by_id("plaintext").expect("plaintext language")
}

/// The language of a path (by file name, then by extension), with a look at the first line (`#!`, `<?xml`, `<?php`).
pub fn detect(path: &str, first_line: &str) -> &'static Language {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    if let Some(l) = LANGUAGES.iter().find(|l| l.files.iter().any(|f| f.eq_ignore_ascii_case(name))) {
        return l;
    }
    let lower = name.to_ascii_lowercase();
    if let Some(dot) = lower.rfind('.') {
        let ext = &lower[dot + 1..];
        // `.h` is C unless the first line says C++ — the user can always change it.
        if let Some(l) = LANGUAGES.iter().find(|l| l.exts.contains(&ext)) {
            return l;
        }
    }
    if lower.starts_with("dockerfile") {
        return by_id("dockerfile").unwrap();
    }
    if lower.starts_with("makefile") {
        return by_id("makefile").unwrap();
    }
    let first = first_line.trim_start_matches('\u{feff}');
    if let Some(rest) = first.strip_prefix("#!") {
        let rest = rest.to_ascii_lowercase();
        for (needle, id) in [("python", "python"), ("node", "javascript"), ("deno", "typescript"), ("ruby", "ruby"), ("perl", "perl"), ("lua", "lua"), ("pwsh", "powershell"), ("php", "php"), ("sh", "shell"), ("bash", "shell"), ("zsh", "shell")] {
            if rest.contains(needle) {
                return by_id(id).unwrap();
            }
        }
    }
    if first.starts_with("<?xml") {
        return by_id("xml").unwrap();
    }
    if first.starts_with("<?php") {
        return by_id("php").unwrap();
    }
    if first.to_ascii_lowercase().starts_with("<!doctype html") || first.to_ascii_lowercase().starts_with("<html") {
        return by_id("html").unwrap();
    }
    plain()
}
