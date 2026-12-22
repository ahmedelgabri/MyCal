use aes_gcm::{
    aead::{Aead, AeadCore, OsRng},
    Aes256Gcm, KeyInit, Nonce,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use security_framework::passwords::{get_generic_password, set_generic_password};

const SERVICE: &str = "com.ahmedelgabri.mycal.tauri";
const ACCOUNT: &str = "Calendar data";
const NOT_FOUND: i32 = -25300;

fn key(create: bool) -> Result<Aes256Gcm, ()> {
    match get_generic_password(SERVICE, ACCOUNT) {
        Ok(bytes) => Aes256Gcm::new_from_slice(&bytes).map_err(|_| ()),
        Err(error) if create && error.code() == NOT_FOUND => {
            let bytes = Aes256Gcm::generate_key(&mut OsRng);
            set_generic_password(SERVICE, ACCOUNT, &bytes).map_err(|_| ())?;
            Ok(Aes256Gcm::new(&bytes))
        }
        Err(_) => Err(()),
    }
}

fn transform(cipher: &Aes256Gcm, encrypt: bool, text: &str) -> Result<String, ()> {
    if encrypt {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let mut bytes = nonce.to_vec();
        bytes.extend(cipher.encrypt(&nonce, text.as_bytes()).map_err(|_| ())?);
        Ok(STANDARD.encode(bytes))
    } else {
        let bytes = STANDARD.decode(text).map_err(|_| ())?;
        let (nonce, data) = bytes.split_at_checked(12).ok_or(())?;
        let plain = cipher
            .decrypt(Nonce::from_slice(nonce), data)
            .map_err(|_| ())?;
        String::from_utf8(plain).map_err(|_| ())
    }
}

// Serialize initial key creation so two account saves cannot encrypt with different keys.
pub fn process(encrypt: bool, text: &str) -> Result<String, ()> {
    static ACCESS: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = ACCESS.lock().map_err(|_| ())?;
    transform(&key(encrypt)?, encrypt, text)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stored_credentials_round_trip_and_reject_corruption_without_touching_keychain() {
        let cipher = Aes256Gcm::new(&Aes256Gcm::generate_key(&mut OsRng));
        let stored = transform(&cipher, true, "test token").unwrap();
        assert_eq!(transform(&cipher, false, &stored).unwrap(), "test token");
        let mut damaged = STANDARD.decode(stored).unwrap();
        damaged[12] ^= 1;
        assert!(transform(&cipher, false, &STANDARD.encode(damaged)).is_err());
        assert!(transform(&cipher, false, "AA==").is_err());
    }
}
