//! Fixed-offset parsing of the CCTP V2 burn message and of the arrival hook. Every read is bounds
//! checked first: a panic after the burn would leave the USDC unclaimable for good.
//!
//! The hook is the source chain's `hookData`, inside the message the user signed and Circle
//! attested, so whoever submits it cannot change a byte of it. All numbers are big-endian.
//!
//! ```text
//! offset  length  field
//! 0       24      reserved, zero (Circle's forwarding marker goes here; zero keeps it out)
//! 24      4       version = 0
//! 28      4       L, the length of the beneficiary strkey: 56 (G or C) or 69 (M)
//! 32      L       beneficiary strkey, ASCII
//! --- action block, 68 bytes ---
//! 32+L    4       action: 0 = deliver plain USDC, 1 = deposit through the adapter
//! 36+L    32      adapter contract id
//! 68+L    16      min_shares, i128
//! 84+L    16      fee, i128, in Stellar USDC units (7 decimals)
//! ```
//!
//! The beneficiary comes first so that a damaged action block still delivers.

use soroban_sdk::{Bytes, BytesN, Env};

use crate::Error;

const DOMAIN_STELLAR: u32 = 27;
const CCTP_VERSION: u32 = 1;

// Offsets in the CCTP V2 message.
const VERSION: u32 = 0;
const SOURCE_DOMAIN: u32 = 4;
const DESTINATION_DOMAIN: u32 = 8;
const NONCE: u32 = 12;
const RECIPIENT: u32 = 76;
const DESTINATION_CALLER: u32 = 108;
// The burn message body starts at 148.
const BODY_VERSION: u32 = 148;
const MINT_RECIPIENT: u32 = 184;
const HOOK: u32 = 376;

// Offsets in the hook.
const HOOK_VERSION: u32 = 24;
const HOOK_LENGTH: u32 = 28;
const STRKEY: u32 = 32;
const ACTION_LEN: u32 = 68;

pub struct Message {
    pub source_domain: u32,
    pub nonce: BytesN<32>,
    pub hook: Bytes,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Kind {
    Deliver,
    Deposit,
}

pub struct Action {
    pub kind: Kind,
    pub adapter: BytesN<32>,
    pub min_shares: i128,
    pub fee: i128,
}

pub struct Hook {
    pub strkey: Bytes,
    /// `None` when the bytes after the beneficiary are not a readable action block: plain
    /// delivery, no fee.
    pub action: Option<Action>,
}

/// `N` bytes at `offset`, or `None` if they are not all there.
fn read<const N: usize>(bytes: &Bytes, offset: u32) -> Option<[u8; N]> {
    let end = offset.checked_add(N as u32)?;
    if end > bytes.len() {
        return None;
    }
    let mut out = [0u8; N];
    bytes.slice(offset..end).copy_into_slice(&mut out);
    Some(out)
}

fn read_u32(bytes: &Bytes, offset: u32) -> Option<u32> {
    read::<4>(bytes, offset).map(u32::from_be_bytes)
}

fn read_i128(bytes: &Bytes, offset: u32) -> Option<i128> {
    read::<16>(bytes, offset).map(i128::from_be_bytes)
}

fn read_word(env: &Env, bytes: &Bytes, offset: u32) -> Result<BytesN<32>, Error> {
    read::<32>(bytes, offset)
        .map(|w| BytesN::from_array(env, &w))
        .ok_or(Error::BadMessage)
}

/// The checks made before anything is minted. `this` and `messenger` are the 32-byte ids of this
/// contract and of Circle's TokenMessengerMinter.
pub fn parse_message(
    env: &Env,
    message: &Bytes,
    this: &BytesN<32>,
    messenger: &BytesN<32>,
) -> Result<Message, Error> {
    if message.len() < HOOK {
        return Err(Error::BadMessage);
    }
    let number = |offset| read_u32(message, offset).ok_or(Error::BadMessage);

    if number(VERSION)? != CCTP_VERSION || number(BODY_VERSION)? != CCTP_VERSION {
        return Err(Error::WrongVersion);
    }
    if number(DESTINATION_DOMAIN)? != DOMAIN_STELLAR {
        return Err(Error::WrongDestinationDomain);
    }
    if read_word(env, message, RECIPIENT)? != *messenger {
        return Err(Error::WrongRecipient);
    }
    if read_word(env, message, MINT_RECIPIENT)? != *this {
        return Err(Error::WrongMintRecipient);
    }
    // Zero means "anyone may complete it". Refusing it here would not protect the message, only
    // stop this contract from delivering it before somebody mints it here unprocessed.
    let caller = read_word(env, message, DESTINATION_CALLER)?;
    if caller != *this && caller.to_array() != [0u8; 32] {
        return Err(Error::WrongDestinationCaller);
    }

    Ok(Message {
        source_domain: number(SOURCE_DOMAIN)?,
        nonce: read_word(env, message, NONCE)?,
        hook: message.slice(HOOK..message.len()),
    })
}

fn parse_action(env: &Env, hook: &Bytes, at: u32) -> Option<Action> {
    if at.checked_add(ACTION_LEN)? != hook.len() || read_u32(hook, HOOK_VERSION)? != 0 {
        return None;
    }
    let kind = match read_u32(hook, at)? {
        0 => Kind::Deliver,
        1 => Kind::Deposit,
        _ => return None,
    };
    let adapter = BytesN::from_array(env, &read::<32>(hook, at + 4)?);
    let min_shares = read_i128(hook, at + 36)?;
    let fee = read_i128(hook, at + 52)?;
    if min_shares < 0 || fee < 0 {
        return None;
    }
    Some(Action {
        kind,
        adapter,
        min_shares,
        fee,
    })
}

/// The beneficiary and, if it can be read, the action. Only a missing beneficiary is an error.
pub fn parse_hook(env: &Env, hook: &Bytes) -> Result<Hook, Error> {
    let length = read_u32(hook, HOOK_LENGTH).ok_or(Error::BadHook)?;
    // G and C strkeys are 56 characters, M strkeys 69. The host checks the rest.
    if length != 56 && length != 69 {
        return Err(Error::BadHook);
    }
    let end = STRKEY + length;
    if end > hook.len() {
        return Err(Error::BadHook);
    }
    Ok(Hook {
        strkey: hook.slice(STRKEY..end),
        action: parse_action(env, hook, end),
    })
}
