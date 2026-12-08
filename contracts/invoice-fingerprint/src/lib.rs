#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env};

#[contracttype]
#[derive(Clone)]
enum Key {
    Issuer,
    Fingerprint(BytesN<32>),
}

#[contract]
pub struct InvoiceFingerprint;

#[contractimpl]
impl InvoiceFingerprint {
    pub fn __constructor(env: Env, issuer: Address) {
        issuer.require_auth();
        env.storage().persistent().set(&Key::Issuer, &issuer);
    }

    pub fn anchor(env: Env, fingerprint: BytesN<32>) -> u32 {
        let store = env.storage().persistent();
        let issuer: Address = store.get(&Key::Issuer).expect("issuer unavailable");
        issuer.require_auth();

        let key = Key::Fingerprint(fingerprint);
        if let Some(ledger) = store.get(&key) {
            return ledger;
        }

        let ledger = env.ledger().sequence();
        store.set(&key, &ledger);
        ledger
    }

    pub fn lookup(env: Env, fingerprint: BytesN<32>) -> Option<u32> {
        env.storage().persistent().get(&Key::Fingerprint(fingerprint))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};

    #[test]
    fn anchors_once_and_reads_the_first_ledger() {
        let env = Env::default();
        env.mock_all_auths();
        let issuer = Address::generate(&env);
        let id = env.register(InvoiceFingerprint, (&issuer,));
        let client = InvoiceFingerprintClient::new(&env, &id);
        let digest = BytesN::from_array(&env, &[
            0xa7, 0xa3, 0xdb, 0x0f, 0x7a, 0xaa, 0x46, 0x9b, 0x0c, 0x22, 0x70, 0xf2, 0xfa,
            0x9e, 0x25, 0xe8, 0x11, 0xe0, 0x40, 0x77, 0x32, 0xaf, 0x18, 0x01, 0x88, 0xdc,
            0x14, 0xc4, 0x2c, 0x03, 0x8c, 0x00,
        ]);

        assert_eq!(client.lookup(&digest), None);
        env.ledger().set_sequence_number(10);
        assert_eq!(client.anchor(&digest), 10);
        env.ledger().set_sequence_number(11);
        assert_eq!(client.anchor(&digest), 10);
        assert_eq!(client.lookup(&digest), Some(10));
    }

    #[test]
    fn rejects_anchor_without_issuer_authorization() {
        let env = Env::default();
        let issuer = Address::generate(&env);
        env.mock_all_auths();
        let id = env.register(InvoiceFingerprint, (&issuer,));
        env.set_auths(&[]);
        let client = InvoiceFingerprintClient::new(&env, &id);
        let digest = BytesN::from_array(&env, &[9; 32]);

        assert!(client.try_anchor(&digest).is_err());
        assert_eq!(client.lookup(&digest), None);
    }
}
