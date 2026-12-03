use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, KeyInit, Mac};
use russh::keys::{
    Algorithm, HashAlg, PublicKey, PublicKeyOrCertificate,
    ssh_key::{
        certificate::CertType,
        known_hosts::{Entry, HostPatterns, KnownHosts, Marker},
    },
};
use serde_json::Value;
use sha1::Sha1;
use std::{
    collections::BTreeMap,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};
use wildmatch::WildMatch;

#[derive(Clone)]
pub(super) struct TrustStore {
    directory: PathBuf,
    endpoint: String,
}

pub(super) struct PendingKey {
    pub destination: String,
    pub fingerprint: String,
    pub expires: tokio::time::Instant,
}

pub(super) fn fingerprint(key: &PublicKey) -> String {
    // Electron uses padded base64 in known_hosts.json.
    format!(
        "SHA256:{}",
        STANDARD.encode(key.fingerprint(HashAlg::Sha256).as_bytes())
    )
}

impl TrustStore {
    pub fn new(hosts_path: &Path, destination: &str) -> Option<Self> {
        let (_, endpoint) = destination.strip_prefix("ssh://")?.split_once('@')?;
        Some(Self {
            directory: hosts_path.parent()?.to_owned(),
            endpoint: endpoint.into(),
        })
    }

    fn pins(&self) -> Result<BTreeMap<String, Value>, String> {
        let path = self.directory.join("known_hosts.json");
        match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|error| format!("Could not read {}: {error}", path.display())),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(error) => Err(format!("Could not read {}: {error}", path.display())),
        }
    }

    pub fn expected(&self) -> Result<Option<String>, String> {
        self.pins()?
            .remove(&self.endpoint)
            .map(|pin| {
                pin.as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| format!("Invalid host key pin for {}", self.endpoint))
            })
            .transpose()
    }

    pub fn pin(&self, fingerprint: &str) -> Result<(), String> {
        let mut pins = self.pins()?;
        if let Some(pin) = pins.get(&self.endpoint) {
            let known = pin.as_str().ok_or("Invalid saved SSH fingerprint")?;
            if !matches_pin(known, fingerprint) {
                return Err(format!(
                    "HOST KEY MISMATCH for {} — expected {known}, got {fingerprint}",
                    self.endpoint
                ));
            }
        }
        pins.insert(self.endpoint.clone(), Value::String(fingerprint.into()));
        let data = serde_json::to_vec_pretty(&pins).map_err(|error| error.to_string())?;
        super::hosts::atomic_write(&self.directory.join("known_hosts.json"), &data)
            .map_err(|error| format!("Could not save SSH fingerprint: {error}"))
    }
}

pub(super) fn matches_pin(expected: &str, offered: &str) -> bool {
    expected.trim_end_matches('=') == offered.trim_end_matches('=')
}

#[derive(Default)]
pub(super) struct KnownKeys(Vec<Entry>);

impl KnownKeys {
    pub fn load(host: &str, port: u16, files: &[PathBuf]) -> Result<Self, String> {
        let name = if port == 22 {
            host.to_owned()
        } else {
            format!("[{host}]:{port}")
        };
        let mut entries = Vec::new();
        for path in files {
            let contents = match fs::read_to_string(path) {
                Ok(contents) => contents,
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(error) => return Err(format!("Could not read {}: {error}", path.display())),
            };
            entries.extend(
                KnownHosts::new(&contents)
                    .filter_map(Result::ok)
                    .filter(|entry| matches_host(entry.host_patterns(), &name)),
            );
        }
        Ok(Self(entries))
    }

    pub fn has_authority(&self) -> bool {
        self.0
            .iter()
            .any(|entry| entry.marker() == Some(&Marker::CertAuthority))
    }

    pub fn has_algorithm(&self, algorithm: &Algorithm) -> bool {
        self.0
            .iter()
            .filter(|entry| entry.marker().is_none())
            .any(|entry| {
                let known = entry.public_key().algorithm();
                known == *algorithm
                    || (known.is_rsa() && matches!(algorithm, Algorithm::Rsa { .. }))
            })
    }

    pub fn verifies(&self, host: &str, offered: &PublicKeyOrCertificate) -> Result<bool, String> {
        let key = offered.public_key();
        let cert = offered.certificate();
        let mut trusted = false;
        for entry in &self.0 {
            let candidate = entry.public_key();
            match entry.marker() {
                Some(Marker::Revoked) => {
                    if candidate.key_data() == key.key_data()
                        || cert.is_some_and(|cert| candidate.key_data() == cert.signature_key())
                    {
                        return Err(format!("Revoked SSH host key for {host}"));
                    }
                }
                Some(Marker::CertAuthority) => {
                    trusted |= cert.is_some_and(|cert| {
                        cert.cert_type() == CertType::Host
                            && cert.critical_options().is_empty()
                            && cert
                                .valid_principals()
                                .iter()
                                .any(|principal| principal.eq_ignore_ascii_case(host))
                            && cert
                                .validate([&candidate.fingerprint(HashAlg::Sha256)])
                                .is_ok()
                    });
                }
                None => trusted |= cert.is_none() && candidate.key_data() == key.key_data(),
            }
        }
        Ok(trusted)
    }
}

fn matches_host(patterns: &HostPatterns, host: &str) -> bool {
    match patterns {
        HostPatterns::HashedName { salt, hash } => Hmac::<Sha1>::new_from_slice(salt)
            .is_ok_and(|mac| mac.chain_update(host.as_bytes()).verify_slice(hash).is_ok()),
        HostPatterns::Patterns(patterns) => {
            let mut matched = false;
            for pattern in patterns {
                if let Some(exclusion) = pattern.strip_prefix('!') {
                    if WildMatch::new_case_insensitive(exclusion).matches(host) {
                        return false;
                    }
                } else {
                    matched |= WildMatch::new_case_insensitive(pattern).matches(host);
                }
            }
            matched
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn pin_matches_electron_and_openssh_fingerprints() {
        let key = PublicKey::from_openssh(
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        )
        .unwrap();
        let bytes = key.to_bytes().unwrap();
        let original = format!("SHA256:{}", STANDARD.encode(Sha256::digest(bytes)));
        assert_eq!(fingerprint(&key), original);
        assert!(matches_pin(
            &fingerprint(&key),
            &key.fingerprint(HashAlg::Sha256).to_string()
        ));
        assert!(!matches_pin(&fingerprint(&key), "SHA256:wrong-key"));
    }

    #[test]
    fn known_hosts_checks_patterns_and_rejects_revoked_keys() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("known_hosts");
        let public_key =
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        let offered = PublicKeyOrCertificate::PublicKey {
            key: PublicKey::from_openssh(public_key).unwrap(),
            hash_alg: None,
        };
        fs::write(&file, format!(
            "*.example.net,!disabled.example.net {public_key}\n@revoked revoked.example.net {public_key}\n"
        )).unwrap();
        for (host, trusted) in [
            ("valid.example.net", Some(true)),
            ("disabled.example.net", Some(false)),
            ("revoked.example.net", None),
        ] {
            let entries = KnownKeys::load(host, 22, std::slice::from_ref(&file)).unwrap();
            assert_eq!(entries.verifies(host, &offered).ok(), trusted);
        }
        let entries = KnownKeys::load("valid.example.net", 2222, &[file]).unwrap();
        assert!(!entries.verifies("valid.example.net", &offered).unwrap());
    }
}
