use std::{collections::HashSet, fmt};

use secrecy::{ExposeSecret, SecretString};
use sha1::{Digest, Sha1};

const PLAYER_HOST: &str = "www.youtube.com";
const PLAYER_PATH: &str = "/youtubei/v1/player";
const PLAYER_ORIGIN: &str = "https://www.youtube.com";

/// A scoped YouTube browser-cookie session. Secret values are never included in Debug output.
pub(crate) struct YouTubeAuth {
    cookie_header: SecretString,
    sapisid: SecretString,
    cookie_count: usize,
}

impl fmt::Debug for YouTubeAuth {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("YouTubeAuth")
            .field("cookie_count", &self.cookie_count)
            .field("has_sapisid", &true)
            .finish()
    }
}

impl YouTubeAuth {
    pub(crate) fn parse_netscape(contents: &str, now_unix_seconds: u64) -> Option<Self> {
        let mut cookies: Vec<(String, String)> = Vec::new();
        let mut seen_names = HashSet::new();

        for raw_line in contents.lines() {
            let line = raw_line.strip_prefix("#HttpOnly_").unwrap_or(raw_line);
            if line.is_empty() || line.starts_with('#') {
                continue;
            }

            let fields: Vec<_> = line.split('\t').collect();
            if fields.len() != 7 {
                continue;
            }

            let domain = fields[0];
            let tailmatch = fields[1].eq_ignore_ascii_case("true");
            let path = fields[2];
            let secure = fields[3].eq_ignore_ascii_case("true");
            let Some(expiry) = fields[4].parse::<u64>().ok() else {
                continue;
            };
            if expiry != 0 && expiry <= now_unix_seconds {
                continue;
            }
            if !secure
                || !domain_applies_to_player(domain, tailmatch)
                || !path_applies_to_player(path)
            {
                continue;
            }

            let name = fields[5];
            let value = fields[6];
            if !valid_cookie_name(name) || !valid_cookie_value(value) {
                continue;
            }

            let name = name.to_owned();
            let value = value.to_owned();
            if !seen_names.insert(name.clone()) {
                if let Some(cookie) = cookies.iter_mut().find(|cookie| cookie.0 == name) {
                    cookie.1 = value;
                }
            } else {
                cookies.push((name, value));
            }
        }

        if cookies.is_empty() {
            return None;
        }

        let sapisid = cookies
            .iter()
            .find(|(name, _)| name == "SAPISID")
            .map(|(_, value)| value.clone())?;
        let cookie_header = cookies
            .iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect::<Vec<_>>()
            .join("; ");

        Some(Self {
            cookie_header: SecretString::new(cookie_header.into_boxed_str()),
            sapisid: SecretString::new(sapisid.into_boxed_str()),
            cookie_count: cookies.len(),
        })
    }

    pub(crate) fn cookie_header(&self) -> &str {
        self.cookie_header.expose_secret()
    }

    pub(crate) fn authorization_header(&self, now_unix_seconds: u64) -> SecretString {
        let input = format!(
            "{now_unix_seconds} {} {PLAYER_ORIGIN}",
            self.sapisid.expose_secret()
        );
        let digest = Sha1::digest(input.as_bytes());
        let signature = digest
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        SecretString::new(format!("SAPISIDHASH {now_unix_seconds}_{signature}").into_boxed_str())
    }
}

fn domain_applies_to_player(domain: &str, tailmatch: bool) -> bool {
    let domain = domain.strip_prefix('.').unwrap_or(domain);
    if !matches!(domain, "youtube.com" | "www.youtube.com") {
        return false;
    }
    if tailmatch {
        PLAYER_HOST == domain || PLAYER_HOST.ends_with(&format!(".{domain}"))
    } else {
        PLAYER_HOST == domain
    }
}

fn path_applies_to_player(path: &str) -> bool {
    let Some(path) = path.strip_prefix('/') else {
        return false;
    };
    let request_path = PLAYER_PATH.strip_prefix('/').unwrap_or(PLAYER_PATH);
    path.is_empty()
        || request_path == path
        || request_path
            .strip_prefix(path)
            .is_some_and(|remainder| remainder.starts_with('/'))
}

fn valid_cookie_name(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|byte| {
            byte.is_ascii_alphanumeric()
                || matches!(
                    byte,
                    b'!' | b'#'
                        | b'$'
                        | b'%'
                        | b'&'
                        | b'\''
                        | b'*'
                        | b'+'
                        | b'-'
                        | b'.'
                        | b'^'
                        | b'_'
                        | b'`'
                        | b'|'
                        | b'~'
                )
        })
}

fn valid_cookie_value(value: &str) -> bool {
    !value
        .bytes()
        .any(|byte| matches!(byte, b';' | b'\r' | b'\n' | b'\0' | b'\t'))
}

#[cfg(test)]
mod tests {
    use super::YouTubeAuth;
    use secrecy::ExposeSecret;

    #[test]
    fn netscape_cookie_file_keeps_only_active_youtube_cookies() {
        let cookies = concat!(
            "# Netscape HTTP Cookie File\n",
            ".youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsession-cookie\n",
            "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t2000000000\tSAPISID\ttest-sapisid\n",
            ".youtube.com\tTRUE\t/\tTRUE\t1600000000\tOLD\texpired-cookie\n",
            ".youtube.com\tTRUE\t/\tFALSE\t2000000000\tINSECURE\tignored-cookie\n",
            ".youtube.com\tTRUE\t/private\tTRUE\t2000000000\tPRIVATE\tignored-cookie\n",
            ".google.com\tTRUE\t/\tTRUE\t2000000000\tOTHER\tother-domain-cookie\n",
        );

        let auth = YouTubeAuth::parse_netscape(cookies, 1_700_000_000).unwrap();

        assert_eq!(
            auth.cookie_header(),
            "SID=session-cookie; SAPISID=test-sapisid"
        );
        assert_eq!(
            auth.authorization_header(1_700_000_000).expose_secret(),
            "SAPISIDHASH 1700000000_14963cac63f39c9532ddd26bf69ca8d5e4d8aab6"
        );
    }

    #[test]
    fn cookie_files_without_sapisid_are_not_used_for_authenticated_playback() {
        let auth = YouTubeAuth::parse_netscape(
            ".youtube.com\tTRUE\t/\tTRUE\t0\tPREF\tfixture-preference\n",
            1_700_000_000,
        );

        assert!(auth.is_none());
    }
}
