//! Byte builders for the CCTP V2 message and the arrival hook, shared by the test modules. The
//! offsets are Circle's (`cctp-utils` message and burn message modules).
extern crate std;

use soroban_sdk::{Bytes, BytesN, Env};

pub const DOMAIN_STELLAR: u32 = 27;
pub const DOMAIN_ARC: u32 = 26;

#[derive(Clone)]
pub struct MessageSpec {
    pub version: u32,
    pub source_domain: u32,
    pub destination_domain: u32,
    pub nonce: [u8; 32],
    pub recipient: [u8; 32],
    pub destination_caller: [u8; 32],
    pub body_version: u32,
    pub mint_recipient: [u8; 32],
    /// 6-decimal units, as burned on the source chain.
    pub amount: u128,
    pub fee_executed: u128,
}

impl MessageSpec {
    pub fn new(this: [u8; 32], messenger: [u8; 32]) -> Self {
        MessageSpec {
            version: 1,
            source_domain: DOMAIN_ARC,
            destination_domain: DOMAIN_STELLAR,
            nonce: [7; 32],
            recipient: messenger,
            destination_caller: this,
            body_version: 1,
            mint_recipient: this,
            amount: 100_000_000, // 100 USDC
            fee_executed: 0,
        }
    }

    pub fn build(&self, env: &Env, hook: &Bytes) -> Bytes {
        let word = |v: u128| {
            let mut w = [0u8; 32];
            w[16..].copy_from_slice(&v.to_be_bytes());
            w
        };
        let mut b = Bytes::new(env);
        b.extend_from_array(&self.version.to_be_bytes());
        b.extend_from_array(&self.source_domain.to_be_bytes());
        b.extend_from_array(&self.destination_domain.to_be_bytes());
        b.extend_from_array(&self.nonce);
        b.extend_from_array(&[1; 32]); // sender
        b.extend_from_array(&self.recipient);
        b.extend_from_array(&self.destination_caller);
        b.extend_from_array(&2000u32.to_be_bytes()); // min finality threshold
        b.extend_from_array(&2000u32.to_be_bytes()); // finality threshold executed
        b.extend_from_array(&self.body_version.to_be_bytes());
        b.extend_from_array(&[2; 32]); // burn token
        b.extend_from_array(&self.mint_recipient);
        b.extend_from_array(&word(self.amount));
        b.extend_from_array(&[3; 32]); // message sender
        b.extend_from_array(&word(self.fee_executed)); // max fee
        b.extend_from_array(&word(self.fee_executed));
        b.extend_from_array(&word(0)); // expiration block
        b.append(hook);
        b
    }
}

/// 24 reserved bytes, version, length, strkey, then whatever follows.
pub fn hook_with_tail(env: &Env, version: u32, strkey: &[u8], tail: &[u8]) -> Bytes {
    let mut b = Bytes::from_array(env, &[0u8; 24]);
    b.extend_from_array(&version.to_be_bytes());
    b.extend_from_array(&(strkey.len() as u32).to_be_bytes());
    b.extend_from_slice(strkey);
    b.extend_from_slice(tail);
    b
}

pub fn action_bytes(
    action: u32,
    adapter: [u8; 32],
    min_shares: i128,
    fee: i128,
) -> std::vec::Vec<u8> {
    let mut v = std::vec::Vec::new();
    v.extend_from_slice(&action.to_be_bytes());
    v.extend_from_slice(&adapter);
    v.extend_from_slice(&min_shares.to_be_bytes());
    v.extend_from_slice(&fee.to_be_bytes());
    v
}

pub fn bytes32(env: &Env, v: [u8; 32]) -> BytesN<32> {
    BytesN::from_array(env, &v)
}
