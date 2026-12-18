//! Web pages for the spreadsheet's "From web page" import (the browser build fetches them itself).

use base64::Engine as _;
use std::io::Read;
use std::time::Duration;

fn get(url: &str) -> Result<Vec<u8>, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("invalid: the address must start with http:// or https://".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(30))).build().into();
    let response = agent.get(url).call().map_err(|e| format!("web page: {e}"))?;
    let mut body = Vec::new();
    response.into_body().into_reader().take(20 << 20).read_to_end(&mut body).map_err(|e| format!("web page: {e}"))?;
    Ok(body)
}

/// The page's bytes as base64 (the core detects the text encoding).
#[tauri::command]
pub async fn fetch_web_page(url: String) -> Result<String, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || get(&url)).await.map_err(|e| e.to_string())??;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[cfg(test)]
mod tests {
    #[test]
    fn refuses_addresses_that_are_not_web() {
        assert!(super::get("file:///c:/x.html").is_err());
    }
}
