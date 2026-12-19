//! Runtime errors: the language's numbers with their messages (Korean or English).

#[derive(Debug, Clone, PartialEq)]
pub struct RtError {
    pub number: i32,
    pub message: String,
    pub source: String,
}

pub type Run<T> = Result<T, RtError>;

impl RtError {
    pub fn new(number: i32) -> RtError {
        RtError { number, message: message(number), source: String::new() }
    }
    pub fn with(number: i32, text: impl Into<String>) -> RtError {
        RtError { number, message: text.into(), source: String::new() }
    }
    /// An error of an object model's method: number 1004 with a reason.
    pub fn app(text: impl Into<String>) -> RtError {
        RtError::with(1004, text)
    }
    /// A text in the user's language.
    pub fn say(number: i32, en: &str, ko: &str) -> RtError {
        RtError::with(number, if super::korean() { ko } else { en })
    }
    /// A member an object does not have here.
    pub fn no_member(object: &str, member: &str) -> RtError {
        RtError::with(438, if super::korean() { format!("{object} 개체에는 여기서 쓸 수 있는 {member} 이(가) 없습니다.") } else { format!("The {object} object has no {member} here.") })
    }
    /// Something macros may not do here, for safety.
    pub fn blocked(what: &str) -> RtError {
        RtError::with(70, if super::korean() { format!("안전을 위해 매크로에서 {what} 을(를) 쓸 수 없습니다.") } else { format!("Macros may not use {what} here, for safety.") })
    }
}

/// The message of an error number.
pub fn message(number: i32) -> String {
    let (en, ko) = match number {
        3 => ("Return without GoSub", "GoSub 없이 Return 을 썼습니다"),
        5 => ("Invalid procedure call or argument", "프로시저 호출 또는 인수가 잘못되었습니다"),
        6 => ("Overflow", "오버플로"),
        7 => ("Out of memory", "메모리가 부족합니다"),
        9 => ("Subscript out of range", "아래 첨자 사용이 잘못되었습니다"),
        10 => ("This array is fixed or temporarily locked", "이 배열은 크기가 고정되었거나 잠겨 있습니다"),
        11 => ("Division by zero", "0으로 나누기"),
        13 => ("Type mismatch", "형식이 일치하지 않습니다"),
        16 => ("Expression too complex", "식이 너무 복잡합니다"),
        18 => ("User interrupt occurred", "사용자가 중단했습니다"),
        20 => ("Resume without error", "오류 없이 Resume 을 썼습니다"),
        28 => ("Out of stack space", "스택 공간이 부족합니다"),
        35 => ("Sub or Function not defined", "Sub 또는 Function 이 정의되지 않았습니다"),
        51 => ("Internal error", "내부 오류"),
        52 => ("Bad file name or number", "파일 이름 또는 번호가 잘못되었습니다"),
        53 => ("File not found", "파일을 찾을 수 없습니다"),
        54 => ("Bad file mode", "파일 모드가 잘못되었습니다"),
        55 => ("File already open", "파일이 이미 열려 있습니다"),
        62 => ("Input past end of file", "파일의 끝을 지나서 입력했습니다"),
        70 => ("Permission denied", "사용 권한이 없습니다"),
        75 => ("Path or file access error", "경로 또는 파일에 접근할 수 없습니다"),
        76 => ("Path not found", "경로를 찾을 수 없습니다"),
        91 => ("Object variable or With block variable not set", "개체 변수 또는 With 블록 변수가 설정되어 있지 않습니다"),
        92 => ("For loop not initialized", "For 루프가 초기화되지 않았습니다"),
        94 => ("Invalid use of Null", "Null 사용이 잘못되었습니다"),
        380 => ("Invalid property value", "속성 값이 잘못되었습니다"),
        424 => ("Object required", "개체가 필요합니다"),
        429 => ("The object cannot be created", "개체를 만들 수 없습니다"),
        438 => ("Object doesn't support this property or method", "개체가 이 속성 또는 메서드를 지원하지 않습니다"),
        445 => ("Object doesn't support this action", "개체가 이 동작을 지원하지 않습니다"),
        448 => ("Named argument not found", "명명된 인수를 찾을 수 없습니다"),
        449 => ("Argument not optional", "인수를 생략할 수 없습니다"),
        450 => ("Wrong number of arguments or invalid property assignment", "인수의 개수가 잘못되었거나 속성 할당이 잘못되었습니다"),
        451 => ("Property let procedure not defined and property get procedure did not return an object", "Property Let 프로시저가 정의되지 않았고 Property Get 프로시저가 개체를 돌려주지 않았습니다"),
        453 => ("A native library function cannot be called", "시스템 라이브러리 함수는 호출할 수 없습니다"),
        457 => ("This key is already associated with an element of this collection", "이 키는 이미 이 컬렉션의 요소와 연결되어 있습니다"),
        1004 => ("Application-defined or object-defined error", "응용 프로그램 정의 오류 또는 개체 정의 오류"),
        5017 => ("Syntax error in regular expression", "정규식의 구문 오류"),
        _ => ("Application-defined or object-defined error", "응용 프로그램 정의 오류 또는 개체 정의 오류"),
    };
    if super::korean() { ko } else { en }.to_string()
}
