//! The macro language: text → tokens → a tree → code for the interpreter (`crate::run`).

pub mod ast;
pub mod compiler;
pub mod lexer;
pub mod parser;

/// A mistake in the code, with its line (1-based, in the code an editor shows).
#[derive(Debug, Clone, PartialEq)]
pub struct SyntaxError {
    pub module: String,
    pub line: u32,
    pub message: String,
}

impl SyntaxError {
    pub fn new(line: u32, message: &str) -> SyntaxError {
        SyntaxError { module: String::new(), line, message: message.into() }
    }
}
