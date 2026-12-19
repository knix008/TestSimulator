//! MyOmniDocs spreadsheet core: the workbook model, the formula engine, number formats,
//! editing operations with undo, and xlsx / ods / xls / csv / html files. See API.md.

pub mod addr;
pub mod api;
pub mod audit;
pub mod calc;
pub mod cf;
pub mod chartx;
pub mod cjknum;
pub mod dates;
pub mod eval;
pub mod filters;
pub mod formula;
pub mod funcdoc;
pub mod io;
pub mod hfpics;
pub mod json;
pub mod links;
pub mod misc;
pub mod model;
pub mod numfmt;
pub mod outline;
mod packed;
pub mod pagefiles;
pub mod pagesetup;
pub mod paste;
pub mod pivot;
pub mod shapes;
pub mod whatif;
pub mod looks;
pub mod changes;
pub mod moreops;
pub mod ops;
pub mod protect;
pub mod solver;
pub mod analysis;
pub mod anaops;
pub mod flashfill;
pub mod tables;
pub mod udf;
pub mod templates;
pub mod util;
pub mod value;
pub mod validity;
pub mod view;
pub mod workbook;

pub use workbook::Workbook;
