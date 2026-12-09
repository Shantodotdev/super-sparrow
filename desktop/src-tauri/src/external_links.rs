//! Links that ask for a new window, such as "GitHub" on a pull request, open in the person's
//! browser. The webview would otherwise ignore them.

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{Url, Wry};

/// Whether a link is a web or mail address. Other schemes could start programs or read files, and
/// links come from untrusted text such as comments.
fn opens_outside(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

/// Hands a new window request to the system's browser and never opens a window in the app.
pub fn open_in_browser(url: Url, _features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    if opens_outside(&url) {
        if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
            eprintln!("open link in the browser: {error}");
        }
    }
    NewWindowResponse::Deny
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_web_and_mail_links_only() {
        for url in [
            "https://github.com/o/r/pull/1",
            "http://example.com",
            "mailto:a@b.co",
        ] {
            assert!(opens_outside(&Url::parse(url).unwrap()), "{url}");
        }
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "vscode://x",
        ] {
            assert!(!opens_outside(&Url::parse(url).unwrap()), "{url}");
        }
    }
}
