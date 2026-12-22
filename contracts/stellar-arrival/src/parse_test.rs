#![allow(clippy::type_complexity)]
extern crate std;

use proptest::prelude::*;
use soroban_sdk::{Bytes, Env};
use std::vec::Vec;

use crate::parse::{parse_hook, parse_message, Kind};
use crate::testkit::*;
use crate::Error;

const G: &[u8] = b"GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const M: &[u8] = b"MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAABUTGI4";
const THIS: [u8; 32] = [0xAA; 32];
const MESSENGER: [u8; 32] = [0xBB; 32];

fn message(env: &Env, spec: &MessageSpec) -> Result<(u32, [u8; 32], Bytes), Error> {
    let hook = Bytes::from_slice(env, b"hook");
    parse_message(
        env,
        &spec.build(env, &hook),
        &bytes32(env, THIS),
        &bytes32(env, MESSENGER),
    )
    .map(|m| (m.source_domain, m.nonce.to_array(), m.hook))
}

#[test]
fn a_well_formed_message_yields_source_domain_nonce_and_hook() {
    let env = Env::default();
    let (domain, nonce, hook) = message(&env, &MessageSpec::new(THIS, MESSENGER)).unwrap();
    assert_eq!(domain, DOMAIN_ARC);
    assert_eq!(nonce, [7; 32]);
    assert_eq!(hook, Bytes::from_slice(&env, b"hook"));
}

#[test]
fn a_zero_destination_caller_is_accepted() {
    // Anyone could complete such a message through MessageTransmitter directly, which would leave
    // the USDC here unprocessed. Accepting it means `arrive` can still deliver it first.
    let env = Env::default();
    let mut spec = MessageSpec::new(THIS, MESSENGER);
    spec.destination_caller = [0; 32];
    assert!(message(&env, &spec).is_ok());
}

#[test]
fn every_wrong_field_is_refused() {
    let env = Env::default();
    let base = MessageSpec::new(THIS, MESSENGER);
    let cases: [(fn(&mut MessageSpec), Error); 6] = [
        (|s| s.version = 2, Error::WrongVersion),
        (|s| s.body_version = 2, Error::WrongVersion),
        (|s| s.recipient = [1; 32], Error::WrongRecipient),
        (|s| s.mint_recipient = [1; 32], Error::WrongMintRecipient),
        (
            |s| s.destination_caller = [1; 32],
            Error::WrongDestinationCaller,
        ),
        (|s| s.destination_domain = 5, Error::WrongDestinationDomain),
    ];
    for (change, expected) in cases {
        let mut spec = base.clone();
        change(&mut spec);
        assert_eq!(message(&env, &spec).err(), Some(expected));
    }
}

#[test]
fn a_truncated_message_is_refused() {
    let env = Env::default();
    let full = MessageSpec::new(THIS, MESSENGER).build(&env, &Bytes::new(&env));
    for len in [0, 147, 148, 375] {
        let res = parse_message(
            &env,
            &full.slice(0..len),
            &bytes32(&env, THIS),
            &bytes32(&env, MESSENGER),
        );
        assert_eq!(res.err(), Some(Error::BadMessage), "length {len}");
    }
}

#[test]
fn a_deposit_action_reads_back() {
    let env = Env::default();
    let tail = action_bytes(1, [9; 32], 1234, 5678);
    let hook = parse_hook(&env, &hook_with_tail(&env, 0, G, &tail)).unwrap();
    assert_eq!(hook.strkey, Bytes::from_slice(&env, G));
    let action = hook.action.unwrap();
    assert_eq!(action.kind, Kind::Deposit);
    assert_eq!(action.adapter.to_array(), [9; 32]);
    assert_eq!(action.min_shares, 1234);
    assert_eq!(action.fee, 5678);
}

#[test]
fn a_deliver_action_and_a_muxed_beneficiary_read_back() {
    let env = Env::default();
    let tail = action_bytes(0, [0; 32], 0, 100);
    let hook = parse_hook(&env, &hook_with_tail(&env, 0, M, &tail)).unwrap();
    assert_eq!(hook.strkey.len(), 69);
    assert_eq!(hook.action.unwrap().kind, Kind::Deliver);
}

#[test]
fn an_unreadable_action_keeps_the_beneficiary_and_drops_the_action() {
    let env = Env::default();
    let good = action_bytes(1, [9; 32], 1, 1);
    let mut long = good.clone();
    long.push(0);
    let cases: [(u32, Vec<u8>); 7] = [
        (0, Vec::new()),                      // the plain forwarder hook
        (0, good[..67].to_vec()),             // one byte short
        (0, long),                            // one byte long
        (1, good.clone()),                    // unknown version
        (0, action_bytes(2, [9; 32], 1, 1)),  // unknown action
        (0, action_bytes(1, [9; 32], 1, -1)), // negative fee
        (0, action_bytes(1, [9; 32], -1, 1)), // negative min_shares
    ];
    for (i, (version, tail)) in cases.iter().enumerate() {
        let hook = parse_hook(&env, &hook_with_tail(&env, *version, G, tail)).unwrap();
        assert_eq!(hook.strkey, Bytes::from_slice(&env, G), "case {i}");
        assert!(hook.action.is_none(), "case {i}");
    }
}

#[test]
fn a_hook_without_a_beneficiary_is_refused() {
    let env = Env::default();
    let cases = [
        Bytes::new(&env),
        Bytes::from_array(&env, &[0; 31]),
        Bytes::from_array(&env, &[0; 32]), // length 0
        hook_with_tail(&env, 0, &G[..55], &[]),
        hook_with_tail(&env, 0, G, &[]).slice(0..87), // declares 56, holds 55
    ];
    for (i, hook) in cases.iter().enumerate() {
        assert_eq!(
            parse_hook(&env, hook).err(),
            Some(Error::BadHook),
            "case {i}"
        );
    }
}

#[test]
fn a_huge_declared_length_does_not_overflow() {
    let env = Env::default();
    let mut hook = Bytes::from_array(&env, &[0; 28]);
    hook.extend_from_array(&u32::MAX.to_be_bytes());
    hook.extend_from_slice(G);
    assert_eq!(parse_hook(&env, &hook).err(), Some(Error::BadHook));
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    /// Any bytes at all: an answer or a typed error, never a panic.
    #[test]
    fn the_hook_parser_never_panics(raw in proptest::collection::vec(any::<u8>(), 0..300)) {
        let env = Env::default();
        let _ = parse_hook(&env, &Bytes::from_slice(&env, &raw));
    }

    /// Any version and any tail after a good beneficiary: the beneficiary is always read, so bad
    /// action bytes can never stop a delivery.
    #[test]
    fn a_good_beneficiary_survives_any_action_bytes(
        version in prop_oneof![Just(0u32), any::<u32>()],
        tail in proptest::collection::vec(any::<u8>(), 0..150),
    ) {
        let env = Env::default();
        let hook = parse_hook(&env, &hook_with_tail(&env, version, G, &tail)).unwrap();
        prop_assert_eq!(hook.strkey, Bytes::from_slice(&env, G));
        if version != 0 || tail.len() != 68 {
            prop_assert!(hook.action.is_none());
        }
    }

    /// Exactly the right length with random content: read or dropped, never a panic.
    #[test]
    fn any_68_byte_action_block_parses(tail in proptest::collection::vec(any::<u8>(), 68)) {
        let env = Env::default();
        let hook = parse_hook(&env, &hook_with_tail(&env, 0, G, &tail)).unwrap();
        if let Some(a) = hook.action {
            prop_assert!(a.fee >= 0 && a.min_shares >= 0);
        }
    }

    #[test]
    fn the_message_parser_never_panics(raw in proptest::collection::vec(any::<u8>(), 0..500)) {
        let env = Env::default();
        let _ = parse_message(
            &env,
            &Bytes::from_slice(&env, &raw),
            &bytes32(&env, THIS),
            &bytes32(&env, MESSENGER),
        );
    }
}

/// The bytes `scripts/arrival/hook.mjs` builds, as asserted by `hook.test.mjs`.
#[test]
fn the_builder_vector_parses() {
    let env = Env::default();
    let adapter = "2022d56e0aba64516f6e62604d296232be864ffdfb84d58613e7423cace02b28";
    let hex = [
        "000000000000000000000000000000000000000000000000",
        "00000000",
        "00000038",
        "4741355a53454a594233374a5243354156434941354d4f50345248544d33333558324b47583349484f4a4150",
        "5035524533344b344b5a564e",
        "00000001",
        adapter,
        "0000000000000000000000003b023380",
        "000000000000000000000000000f4240",
    ]
    .concat();
    let bytes = |h: &str| -> Vec<u8> {
        (0..h.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap())
            .collect()
    };
    let hook = parse_hook(&env, &Bytes::from_slice(&env, &bytes(&hex))).unwrap();
    assert_eq!(hook.strkey, Bytes::from_slice(&env, G));
    let action = hook.action.unwrap();
    assert_eq!(action.kind, Kind::Deposit);
    assert_eq!(action.adapter.to_array()[..], bytes(adapter)[..]);
    assert_eq!(action.min_shares, 990_000_000);
    assert_eq!(action.fee, 1_000_000);
}
