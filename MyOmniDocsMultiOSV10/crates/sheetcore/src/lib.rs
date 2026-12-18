//! MyOmniDocs spreadsheet core: the workbook model, the formula engine, number formats,
//! editing operations with undo, and xlsx / ods / xls / csv / html files. See API.md.

pub mod addr;
pub mod api;
pub mod calc;
pub mod cf;
pub mod dates;
pub mod eval;
pub mod formula;
pub mod funcdoc;
pub mod io;
pub mod json;
pub mod model;
pub mod numfmt;
pub mod outline;
pub mod pivot;
pub mod whatif;
pub mod ops;
pub mod protect;
pub mod templates;
pub mod util;
pub mod value;
pub mod workbook;

pub use workbook::Workbook;
