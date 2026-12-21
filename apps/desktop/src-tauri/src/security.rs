use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::{
    aead::{Aead, KeyInit, OsRng},
    Aes256Gcm, Nonce,
};
use anyhow::{Context, Result};
use keyring::Entry;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use crate::credential_storage;

const SERVICE_NAME: &str = "dora_db_client";
const KEY_NAME: &str = "dora_encryption_key";

static KEY_CREATION: Mutex<()> = Mutex::new(());

/// The key, once it has been read from its home store. Every `encrypt` and
/// `decrypt` used to fetch it again, which on the OS keyring is a D-Bus round
/// trip per call: listing N saved connections cost N keyring lookups.
static CACHED_KEY: OnceLock<[u8; 32]> = OnceLock::new();

enum KeyringRead {
    Found(String),
    NoEntry,
    Error(String),
}

trait KeyringStore {
    fn get_password(&self) -> KeyringRead;
    fn set_password(&self, value: &str) -> std::result::Result<(), String>;
}

struct OsKeyringStore;

impl KeyringStore for OsKeyringStore {
    fn get_password(&self) -> KeyringRead {
        let entry = match Entry::new(SERVICE_NAME, KEY_NAME) {
            Ok(entry) => entry,
            Err(error) => return KeyringRead::Error(error.to_string()),
        };
        match entry.get_password() {
            Ok(hex_key) => KeyringRead::Found(hex_key),
            Err(keyring::Error::NoEntry) => KeyringRead::NoEntry,
            Err(error) => KeyringRead::Error(error.to_string()),
        }
    }

    fn set_password(&self, value: &str) -> std::result::Result<(), String> {
        let entry = Entry::new(SERVICE_NAME, KEY_NAME).map_err(|error| error.to_string())?;
        entry.set_password(value).map_err(|error| error.to_string())
    }
}

#[cfg(test)]
thread_local! {
    pub(crate) static TEST_KEY: std::cell::Cell<[u8; 32]> = const { std::cell::Cell::new([42; 32]) };
}

fn get_or_create_key() -> Result<[u8; 32]> {
    #[cfg(test)]
    if cfg!(test) {
        return Ok(TEST_KEY.get());
    }

    if let Some(key) = CACHED_KEY.get() {
        return Ok(*key);
    }

    // Without this, concurrent first calls each generate and store a different key.
    let _guard = KEY_CREATION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(key) = CACHED_KEY.get() {
        return Ok(*key);
    }

    if !credential_storage::uses_os_keyring() {
        let key = get_or_create_fallback_key()?;
        return Ok(*CACHED_KEY.get_or_init(|| key));
    }

    get_or_create_keyring_key_with(&CACHED_KEY, &OsKeyringStore, get_or_create_fallback_key)
}

/// Only a key that came from the keyring itself is cached. A fallback-file key
/// returned because the keyring failed this once is not, so the next call
/// tries the keyring again exactly as before.
fn get_or_create_keyring_key_with<F>(
    cache: &OnceLock<[u8; 32]>,
    keyring: &dyn KeyringStore,
    fallback: F,
) -> Result<[u8; 32]>
where
    F: FnOnce() -> Result<[u8; 32]>,
{
    if let Some(key) = cache.get() {
        return Ok(*key);
    }

    match keyring.get_password() {
        KeyringRead::Found(hex_key) => {
            let key = decode_key_hex(&hex_key).context("Failed to decode stored encryption key")?;
            Ok(*cache.get_or_init(|| key))
        }
        KeyringRead::NoEntry => {
            let key = Aes256Gcm::generate_key(OsRng);
            let key_bytes: &[u8] = key.as_slice();
            let hex_key = hex::encode(key_bytes);

            if let Err(error) = keyring.set_password(&hex_key) {
                log::debug!(
                    "Failed to save Dora encryption key to OS keyring; using local fallback key file: {error}"
                );
                return fallback();
            }

            let mut key_arr = [0u8; 32];
            key_arr.copy_from_slice(key_bytes);
            Ok(*cache.get_or_init(|| key_arr))
        }
        KeyringRead::Error(error) => {
            log::debug!(
                "OS keyring read failed for Dora encryption key; using local fallback key file: {error}"
            );
            fallback()
        }
    }
}

fn decode_key_hex(hex_key: &str) -> Result<[u8; 32]> {
    let key_bytes = hex::decode(hex_key.trim()).context("Failed to decode encryption key")?;
    if key_bytes.len() != 32 {
        anyhow::bail!("Stored key has invalid length");
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&key_bytes);
    Ok(key)
}

fn get_or_create_fallback_key() -> Result<[u8; 32]> {
    let path = credential_storage::fallback_key_path()?;
    load_or_create_fallback_key_at(&path)
}

fn load_or_create_fallback_key_at(path: &Path) -> Result<[u8; 32]> {
    if path.exists() {
        let hex_key = fs::read_to_string(path).with_context(|| {
            format!("Failed to read fallback encryption key: {}", path.display())
        })?;
        return decode_key_hex(&hex_key)
            .with_context(|| format!("Invalid fallback encryption key: {}", path.display()));
    }

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).with_context(|| {
            format!(
                "Failed to create fallback encryption key directory: {}",
                parent.display()
            )
        })?;
    }

    let key = Aes256Gcm::generate_key(OsRng);
    let key_bytes: &[u8] = key.as_slice();
    fs::write(path, hex::encode(key_bytes)).with_context(|| {
        format!(
            "Failed to write fallback encryption key: {}",
            path.display()
        )
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).with_context(|| {
            format!(
                "Failed to restrict fallback encryption key permissions: {}",
                path.display()
            )
        })?;
    }

    let mut key_arr = [0u8; 32];
    key_arr.copy_from_slice(key_bytes);
    Ok(key_arr)
}

fn encrypt_with_key(key: &[u8; 32], plaintext: &str) -> Result<String> {
    let cipher = Aes256Gcm::new(key.into());

    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|e| anyhow::anyhow!("Encryption failed: {}", e))?;

    let mut result = Vec::with_capacity(nonce_bytes.len() + ciphertext.len());
    result.extend_from_slice(&nonce_bytes);
    result.extend_from_slice(&ciphertext);

    Ok(hex::encode(result))
}

/// Whether a stored value has the shape `encrypt` writes: hex of a 12 byte nonce
/// and a 16 byte tag, plus the data. Anything else is a legacy plaintext value.
pub(crate) fn looks_encrypted(value: &str) -> bool {
    value.len() >= 2 * (12 + 16)
        && value.len() % 2 == 0
        && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn decode_ciphertext(hex_data: &str) -> Result<([u8; 12], Vec<u8>)> {
    let data = hex::decode(hex_data).context("Failed to decode hex string")?;

    if data.len() < 12 {
        anyhow::bail!("Data too short to contain nonce");
    }

    let (nonce_slice, ciphertext) = data.split_at(12);
    let mut nonce_bytes = [0u8; 12];
    nonce_bytes.copy_from_slice(nonce_slice);
    Ok((nonce_bytes, ciphertext.to_vec()))
}

fn decrypt_hex_with_candidates<F>(
    hex_data: &str,
    primary_key: &[u8; 32],
    alternates: F,
) -> Result<String>
where
    F: FnOnce(&[u8; 32]) -> Vec<[u8; 32]>,
{
    let (nonce_bytes, ciphertext) = decode_ciphertext(hex_data)?;
    let nonce = Nonce::from_slice(&nonce_bytes);

    let plaintext_bytes = match decrypt_with(primary_key, nonce, &ciphertext) {
        Ok(bytes) => bytes,
        Err(error) => alternates(primary_key)
            .iter()
            .find_map(|candidate| decrypt_with(candidate, nonce, &ciphertext).ok())
            .ok_or(error)?,
    };

    let plaintext =
        String::from_utf8(plaintext_bytes).context("Decrypted data is not valid UTF-8")?;

    Ok(plaintext)
}

pub fn encrypt(plaintext: &str) -> Result<String> {
    let key = get_or_create_key()?;
    encrypt_with_key(&key, plaintext)
}

pub fn decrypt(hex_data: &str) -> Result<String> {
    // Reject malformed input before touching the OS keyring or fallback file.
    let _ = decode_ciphertext(hex_data)?;
    let key = get_or_create_key()?;
    decrypt_hex_with_candidates(hex_data, &key, alternate_keys)
}

fn decrypt_with(
    key: &[u8; 32],
    nonce: &Nonce<aes_gcm::aead::consts::U12>,
    ciphertext: &[u8],
) -> Result<Vec<u8>> {
    Aes256Gcm::new(key.into())
        .decrypt(nonce, ciphertext)
        .map_err(|e| anyhow::anyhow!("Decryption failed: {}", e))
}

/// A keyring error during one session makes Dora encrypt with the fallback
/// key file, and a later session encrypts with the keyring key again. Rows
/// written by either stay readable because decryption also tries the other
/// key that already exists. Nothing is created here.
fn alternate_keys(current: &[u8; 32]) -> Vec<[u8; 32]> {
    if cfg!(test) {
        return Vec::new();
    }
    alternate_keys_with(
        current,
        credential_storage::fallback_key_path().ok(),
        &OsKeyringStore,
    )
}

fn alternate_keys_with(
    current: &[u8; 32],
    fallback_path: Option<PathBuf>,
    keyring: &dyn KeyringStore,
) -> Vec<[u8; 32]> {
    let fallback = fallback_path
        .filter(|path| path.exists())
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|hex_key| decode_key_hex(&hex_key).ok());
    let keyring_key = match keyring.get_password() {
        KeyringRead::Found(hex_key) => decode_key_hex(&hex_key).ok(),
        KeyringRead::NoEntry | KeyringRead::Error(_) => None,
    };

    let mut keys: Vec<[u8; 32]> = Vec::new();
    for key in [fallback, keyring_key].into_iter().flatten() {
        if key != *current && !keys.contains(&key) {
            keys.push(key);
        }
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use uuid::Uuid;

    struct TempKeyFile {
        dir: PathBuf,
        path: PathBuf,
    }

    impl TempKeyFile {
        fn new(prefix: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("dora-sec-{prefix}-{}", Uuid::new_v4()));
            let path = dir.join("nested").join("encryption.key");
            Self { dir, path }
        }
    }

    impl Drop for TempKeyFile {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    enum MockMode {
        FailRead(&'static str),
        NoEntryFailWrite(&'static str),
        Ready(Option<String>),
    }

    struct MockKeyring {
        mode: RefCell<MockMode>,
        reads: std::cell::Cell<usize>,
    }

    impl MockKeyring {
        fn new(mode: MockMode) -> Self {
            Self {
                mode: RefCell::new(mode),
                reads: std::cell::Cell::new(0),
            }
        }

        fn set_mode(&self, mode: MockMode) {
            *self.mode.borrow_mut() = mode;
        }

        fn read_count(&self) -> usize {
            self.reads.get()
        }
    }

    impl KeyringStore for MockKeyring {
        fn get_password(&self) -> KeyringRead {
            self.reads.set(self.reads.get() + 1);
            match &*self.mode.borrow() {
                MockMode::FailRead(msg) => KeyringRead::Error((*msg).to_string()),
                MockMode::NoEntryFailWrite(_) => KeyringRead::NoEntry,
                MockMode::Ready(Some(value)) => KeyringRead::Found(value.clone()),
                MockMode::Ready(None) => KeyringRead::NoEntry,
            }
        }

        fn set_password(&self, value: &str) -> std::result::Result<(), String> {
            let mut mode = self.mode.borrow_mut();
            match &mut *mode {
                MockMode::NoEntryFailWrite(msg) => Err((*msg).to_string()),
                MockMode::FailRead(msg) => Err((*msg).to_string()),
                MockMode::Ready(slot) => {
                    *slot = Some(value.to_string());
                    Ok(())
                }
            }
        }
    }

    /// The key is fetched from its store once and reused from the cache on
    /// subsequent calls without another keyring lookup.
    #[test]
    fn the_key_is_cached_after_first_use() {
        let temp = TempKeyFile::new("cache-once");
        let cache: OnceLock<[u8; 32]> = OnceLock::new();
        let keyring = MockKeyring::new(MockMode::Ready(None));
        let secret = "postgresql://user:password@localhost:5432/mydb";

        let first = get_or_create_keyring_key_with(&cache, &keyring, || {
            load_or_create_fallback_key_at(&temp.path)
        })
        .expect("first key");
        assert_eq!(keyring.read_count(), 1);
        assert_eq!(cache.get().copied(), Some(first));

        let second = get_or_create_keyring_key_with(&cache, &keyring, || {
            load_or_create_fallback_key_at(&temp.path)
        })
        .expect("cached key");
        assert_eq!(second, first);
        assert_eq!(keyring.read_count(), 1);

        let encrypted = encrypt_with_key(&first, secret).expect("encryption should succeed");
        let decrypted = decrypt_hex_with_candidates(&encrypted, &second, |_| Vec::new())
            .expect("decryption should succeed");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn test_encrypt_decrypt_roundtrip() {
        let original = "postgresql://user:password@localhost:5432/mydb";

        let encrypted = encrypt(original).expect("Encryption should succeed");

        assert_ne!(encrypted, original);
        assert!(encrypted.len() > original.len());

        let decrypted = decrypt(&encrypted).expect("Decryption should succeed");

        assert_eq!(decrypted, original);
    }

    #[test]
    fn test_decrypt_invalid_hex() {
        let result = decrypt("not-valid-hex");
        assert!(result.is_err());
    }

    #[test]
    fn test_decrypt_too_short() {
        let result = decrypt("abcd1234");
        assert!(result.is_err());
    }

    #[test]
    fn test_encrypt_empty_string() {
        let encrypted = encrypt("").expect("Should encrypt empty string");
        let decrypted = decrypt(&encrypted).expect("Should decrypt empty string");
        assert_eq!(decrypted, "");
    }

    #[test]
    fn test_encrypt_unicode() {
        let original = "postgresql://user:пароль@localhost/数据库";
        let encrypted = encrypt(original).expect("Should encrypt unicode");
        let decrypted = decrypt(&encrypted).expect("Should decrypt unicode");
        assert_eq!(decrypted, original);
    }

    #[test]
    fn fallback_key_file_is_created_reused_restricted_and_validated() {
        let temp = TempKeyFile::new("fallback");

        let first = load_or_create_fallback_key_at(&temp.path).expect("create fallback key");
        assert!(temp.path.exists(), "fallback key file should be created");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&temp.path)
                .expect("read metadata")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600, "fallback key file must be owner-only (0600)");
        }

        let second = load_or_create_fallback_key_at(&temp.path).expect("reload fallback key");
        assert_eq!(first, second, "fallback key must stay stable across reads");

        // A corrupted fallback key must fail instead of being silently overwritten.
        fs::write(&temp.path, "not-valid-hex").expect("write invalid hex");
        let bad_hex = load_or_create_fallback_key_at(&temp.path);
        assert!(bad_hex.is_err(), "invalid hex fallback key must error");
        assert_eq!(
            fs::read_to_string(&temp.path).expect("read corrupt file"),
            "not-valid-hex"
        );

        // Wrong key length must also be rejected.
        fs::write(&temp.path, hex::encode([7u8; 16])).expect("write short key");
        let short_key = load_or_create_fallback_key_at(&temp.path);
        assert!(short_key.is_err(), "short fallback key must error");
    }

    #[test]
    fn keyring_failure_falls_back_without_caching_and_recovers_while_keeping_rows_readable() {
        let temp = TempKeyFile::new("keyring-recovery");
        let cache: OnceLock<[u8; 32]> = OnceLock::new();
        let keyring = MockKeyring::new(MockMode::FailRead("D-Bus secret service locked"));

        // 1. Keyring fails -> falls back to local file, does NOT poison cache.
        let outage_key = get_or_create_keyring_key_with(&cache, &keyring, || {
            load_or_create_fallback_key_at(&temp.path)
        })
        .expect("should fall back to file when keyring fails");
        assert!(
            cache.get().is_none(),
            "fallback key returned during a keyring outage must not be cached"
        );
        let written_during_outage =
            encrypt_with_key(&outage_key, "secret-during-outage").expect("encrypt with fallback");

        // 2. Keyring recovers -> next lookup reads & caches the keyring key.
        let keyring_key = [0xABu8; 32];
        keyring.set_mode(MockMode::Ready(Some(hex::encode(keyring_key))));
        let recovered_key = get_or_create_keyring_key_with(&cache, &keyring, || {
            load_or_create_fallback_key_at(&temp.path)
        })
        .expect("should read key once keyring recovers");
        assert_eq!(recovered_key, keyring_key);
        assert_eq!(
            cache.get().copied(),
            Some(keyring_key),
            "recovered keyring key should now be cached"
        );
        let written_after_recovery = encrypt_with_key(&recovered_key, "secret-after-recovery")
            .expect("encrypt with keyring");

        // 3. Rows written during the outage AND after recovery stay readable.
        let decrypted_outage =
            decrypt_hex_with_candidates(&written_during_outage, &recovered_key, |current| {
                alternate_keys_with(current, Some(temp.path.clone()), &keyring)
            })
            .expect("row encrypted during keyring outage should remain decryptable");
        assert_eq!(decrypted_outage, "secret-during-outage");

        let decrypted_recovered =
            decrypt_hex_with_candidates(&written_after_recovery, &outage_key, |current| {
                alternate_keys_with(current, Some(temp.path.clone()), &keyring)
            })
            .expect("row encrypted with keyring should remain decryptable via alternate key");
        assert_eq!(decrypted_recovered, "secret-after-recovery");
    }

    #[test]
    fn keyring_no_entry_write_failure_falls_back_without_caching_then_recovers() {
        let temp = TempKeyFile::new("keyring-write-fail");
        let cache: OnceLock<[u8; 32]> = OnceLock::new();
        let keyring = MockKeyring::new(MockMode::NoEntryFailWrite("keyring read-only"));

        let fallback_key = get_or_create_keyring_key_with(&cache, &keyring, || {
            load_or_create_fallback_key_at(&temp.path)
        })
        .expect("write failure should fall back to local key file");
        assert!(
            cache.get().is_none(),
            "fallback key after failed keyring write must not be cached"
        );
        assert_eq!(
            fallback_key,
            load_or_create_fallback_key_at(&temp.path).expect("reload fallback")
        );

        // Once the keyring becomes writable, NoEntry generates, stores, and caches a new key.
        keyring.set_mode(MockMode::Ready(None));
        let stored_key = get_or_create_keyring_key_with(&cache, &keyring, || {
            load_or_create_fallback_key_at(&temp.path)
        })
        .expect("recovered writable keyring should generate and cache key");
        assert_eq!(cache.get().copied(), Some(stored_key));
        assert_ne!(stored_key, fallback_key);
    }
}
