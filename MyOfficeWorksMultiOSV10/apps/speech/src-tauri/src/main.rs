#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! MySpeechMaster on its own (the development tests run it); MyOfficeWorks runs the same program
//! from its executable.
fn main() {
    myspeechmaster_lib::run()
}
