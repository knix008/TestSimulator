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

/// The messages of the parser and compiler in Korean.
const KOREAN: &[(&str, &str)] = &[
    ("Do without Loop", "Do 에 맞는 Loop 이 없습니다"),
    ("For without Next", "For 에 맞는 Next 가 없습니다"),
    ("If without End If", "If 에 맞는 End If 가 없습니다"),
    ("Select without End Select", "Select 에 맞는 End Select 가 없습니다"),
    ("While without Wend", "While 에 맞는 Wend 가 없습니다"),
    ("With without End With", "With 에 맞는 End With 가 없습니다"),
    ("Enum without End Enum", "Enum 에 맞는 End Enum 이 없습니다"),
    ("Type without End Type", "Type 에 맞는 End Type 이 없습니다"),
    ("Sub without End Sub", "Sub 에 맞는 End Sub 가 없습니다"),
    ("Function without End Function", "Function 에 맞는 End Function 이 없습니다"),
    ("Property without End Property", "Property 에 맞는 End Property 가 없습니다"),
    ("Debug has Print and Assert", "Debug 에는 Print 와 Assert 만 있습니다"),
    ("this cannot be assigned", "여기에는 값을 넣을 수 없습니다"),
    ("this cannot be called", "이것은 호출할 수 없습니다"),
    ("the loop needs a simple variable", "반복에는 단순한 변수가 필요합니다"),
    ("Me is only for classes, forms and documents", "Me 는 클래스, 폼, 문서 모듈에서만 쓸 수 있습니다"),
    ("a name starting with a point needs a With block", "점으로 시작하는 이름은 With 블록 안에서만 쓸 수 있습니다"),
    ("Mid needs a text and a position", "Mid 에는 텍스트와 위치가 필요합니다"),
    ("a statement is expected", "문이 필요합니다"),
    ("a statement outside a procedure", "프로시저 밖에 있는 문입니다"),
    ("an expression is expected", "식이 필요합니다"),
    ("expected Get, Let or Set", "Get, Let 또는 Set 이 필요합니다"),
    ("expected Sub, Function, Property, For or Do", "Sub, Function, Property, For 또는 Do 가 필요합니다"),
    ("expected a comparison", "비교가 필요합니다"),
    ("expected a label", "레이블이 필요합니다"),
    ("expected a name", "이름이 필요합니다"),
    ("expected the end of the statement", "문이 끝나야 합니다"),
    ("unknown Option", "알 수 없는 Option 입니다"),
    ("unexpected _", "_ 를 쓸 수 없는 곳입니다"),
    ("the array's bounds are wrong", "배열의 범위가 잘못되었습니다"),
    ("the array is too large", "배열이 너무 큽니다"),
    ("number too large", "숫자가 너무 큽니다"),
    ("bad number", "숫자가 잘못되었습니다"),
    ("bad #If condition", "#If 조건이 잘못되었습니다"),
    ("an argument is missing", "인수가 빠졌습니다"),
    ("a text without its closing quote", "텍스트의 닫는 따옴표가 없습니다"),
    ("a constant is expected", "상수가 필요합니다"),
    ("a Type contains itself", "Type 이 자기 자신을 포함합니다"),
    ("[ without ]", "[ 에 맞는 ] 가 없습니다"),
    ("#End If without #If", "#End If 에 맞는 #If 가 없습니다"),
    ("#ElseIf without #If", "#ElseIf 에 맞는 #If 가 없습니다"),
    ("#Else without #If", "#Else 에 맞는 #If 가 없습니다"),
];
/// Messages with a name in them: before and after it.
const KOREAN_NAMED: &[(&str, &str, &str, &str)] = &[
    ("the type ", " is not defined", "형식 ", " 이(가) 정의되지 않았습니다"),
    ("the Sub or Function ", " is not defined", "Sub 또는 Function ", " 이(가) 정의되지 않았습니다"),
    ("", " cannot be used here", "여기서 쓸 수 없습니다: ", ""),
    ("the label ", " is not defined", "레이블 ", " 이(가) 정의되지 않았습니다"),
    ("the constant ", " depends on itself", "상수 ", " 이(가) 자기 자신에 의존합니다"),
    ("the variable ", " is not declared", "변수 ", " 이(가) 선언되지 않았습니다"),
    ("unexpected character ", "", "쓸 수 없는 문자입니다: ", ""),
    ("unexpected ", "", "여기에 쓸 수 없습니다: ", ""),
    ("expected ", "", "필요합니다: ", ""),
    ("", " is declared twice", "", " 이(가) 두 번 선언되었습니다"),
    ("", " is not a constant", "", " 은(는) 상수가 아닙니다"),
    ("", " is not declared", "", " 이(가) 선언되지 않았습니다"),
    ("the label ", " is there twice", "레이블 ", " 이(가) 두 번 있습니다"),
    ("Exit ", " outside its loop", "반복문 밖의 Exit ", " 입니다"),
    ("", " can only be assigned", "", " 에는 값을 넣을 수만 있습니다"),
    ("", " cannot be assigned", "", " 에는 값을 넣을 수 없습니다"),
    ("", " has too many arguments", "", " 의 인수가 너무 많습니다"),
    ("", " is a Sub and gives no value", "", " 은(는) Sub 이므로 값을 돌려주지 않습니다"),
    ("", " is a constant", "", " 은(는) 상수입니다"),
    ("", " is not a procedure", "", " 은(는) 프로시저가 아닙니다"),
    ("", " is not a value", "", " 은(는) 값이 아닙니다"),
    ("", " is not an array", "", " 은(는) 배열이 아닙니다"),
    ("", " takes no arguments", "", " 은(는) 인수를 받지 않습니다"),
    ("", " is not defined", "", " 이(가) 정의되지 않았습니다"),
];

impl SyntaxError {
    /// The message in the user's language.
    pub fn text(&self) -> String {
        if !crate::run::korean() {
            return self.message.clone();
        }
        if let Some(k) = KOREAN.iter().find(|k| k.0 == self.message) {
            return k.1.into();
        }
        for (a, b, x, y) in KOREAN_NAMED {
            if let Some(name) = self.message.strip_prefix(a).and_then(|m| m.strip_suffix(b)) {
                return format!("{x}{name}{y}");
            }
        }
        if let Some((a, b)) = self.message.split_once(" has no ") {
            return format!("{a} 에 {b} 이(가) 없습니다");
        }
        self.message.clone()
    }
}
