//! The failure table, run against a stand-in for Circle's MessageTransmitter.
//!
//! No test mocks authorisation around `arrive`: after setup the environment enforces real auth, so
//! the pull the contract authorises for its adapter, and the nested transfers below it, are checked
//! by the host as they would be on chain.
// Tables of closures read better here than named types.
#![allow(clippy::type_complexity)]
extern crate std;

use proptest::prelude::*;
use soroban_sdk::testutils::{
    Address as _, AuthorizedFunction, Deployer as _, Events as _, Ledger as _, MockAuth,
    MockAuthInvoke,
};
use soroban_sdk::xdr;
use soroban_sdk::{
    address_payload::AddressPayload, contract, contracterror, contractimpl, contracttype,
    panic_with_error, symbol_short, token, Address, Bytes, BytesN, Env, Event as _, IntoVal,
    String, Symbol, TryFromVal, Val,
};
use std::vec;
use std::vec::Vec;
use xebra_arrival_adapter::DefindexAdapter;
use xebra_arrival_mock_vault::{MockVault, MockVaultClient};

use crate::testkit::*;
use crate::{Arrived, Error, Receipt, XebraArrival, XebraArrivalClient};

// ---------------------------------------------------------------------------
// Stand-in for Circle: the checks that matter here, and the mint
// ---------------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CircleError {
    BadAttestation = 1,
    InvalidDestinationCaller = 6906,
    NonceAlreadyUsed = 6911,
}

#[contracttype]
pub enum CircleKey {
    Usdc,
    Used(BytesN<32>),
}

#[contract]
pub struct MockTransmitter;

#[contractimpl]
impl MockTransmitter {
    pub fn __constructor(env: Env, usdc: Address) {
        env.storage().instance().set(&CircleKey::Usdc, &usdc);
    }

    pub fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool {
        caller.require_auth();
        if attestation != Bytes::from_slice(&env, b"ok") {
            panic_with_error!(&env, CircleError::BadAttestation);
        }
        let word = |offset: u32| {
            let mut w = [0u8; 32];
            message.slice(offset..offset + 32).copy_into_slice(&mut w);
            w
        };
        let destination_caller = word(108);
        if destination_caller != [0; 32] && destination_caller != contract_id(&caller) {
            panic_with_error!(&env, CircleError::InvalidDestinationCaller);
        }
        let nonce = CircleKey::Used(BytesN::from_array(&env, &word(12)));
        if env.storage().persistent().has(&nonce) {
            panic_with_error!(&env, CircleError::NonceAlreadyUsed);
        }
        env.storage().persistent().set(&nonce, &true);

        let low = |offset: u32| u128::from_be_bytes(word(offset)[16..].try_into().unwrap()) as i128;
        let minted = (low(216) - low(312)) * 10; // 6 to 7 decimals
        let recipient =
            AddressPayload::ContractIdHash(BytesN::from_array(&env, &word(184))).to_address(&env);
        let usdc: Address = env.storage().instance().get(&CircleKey::Usdc).unwrap();
        token::StellarAssetClient::new(&env, &usdc).mint(&recipient, &minted);
        true
    }
}

// ---------------------------------------------------------------------------
// Somebody else's contract standing between the submitter and `arrive`
// ---------------------------------------------------------------------------

#[contract]
pub struct Forwarder;

#[contractimpl]
impl Forwarder {
    pub fn forward(env: Env, arrival: Address, message: Bytes, attestation: Bytes) -> Receipt {
        XebraArrivalClient::new(&env, &arrival).arrive(&message, &attestation)
    }
}

// ---------------------------------------------------------------------------
// Adapters that misbehave
// ---------------------------------------------------------------------------

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Mode {
    Panics,
    Errors,
    PullsThenPanics,
    TakesNothing,
    TakesHalf,
    GivesHalfBack,
    TakesTooMuch,
    TakesTwice,
    SendsElsewhere,
    ReturnsGarbage,
    Reenters,
    BurnsBudget,
}

#[contracttype]
pub enum BadKey {
    Usdc,
    Mode,
}

#[contract]
pub struct BadAdapter;

#[contractimpl]
impl BadAdapter {
    pub fn __constructor(env: Env, usdc: Address, mode: Mode) {
        env.storage().instance().set(&BadKey::Usdc, &usdc);
        env.storage().instance().set(&BadKey::Mode, &mode);
    }

    pub fn deposit(
        env: Env,
        from: Address,
        _beneficiary: Address,
        amount: i128,
        _min_shares: i128,
    ) -> Val {
        let usdc: Address = env.storage().instance().get(&BadKey::Usdc).unwrap();
        let mode: Mode = env.storage().instance().get(&BadKey::Mode).unwrap();
        let usdc = token::Client::new(&env, &usdc);
        let this = env.current_contract_address();
        let shares = 1i128;
        match mode {
            Mode::Panics => panic!("no"),
            Mode::Errors => panic_with_error!(&env, CircleError::BadAttestation),
            Mode::PullsThenPanics => {
                usdc.transfer(&from, &this, &amount);
                panic!("changed my mind")
            }
            Mode::TakesNothing => {}
            Mode::TakesHalf => usdc.transfer(&from, &this, &(amount / 2)),
            Mode::GivesHalfBack => {
                usdc.transfer(&from, &this, &amount);
                usdc.transfer(&this, &from, &(amount / 2));
            }
            Mode::TakesTooMuch => usdc.transfer(&from, &this, &(amount + 1)),
            Mode::TakesTwice => {
                usdc.transfer(&from, &this, &amount);
                usdc.transfer(&from, &this, &amount);
            }
            Mode::SendsElsewhere => usdc.transfer(&from, Address::generate(&env), &amount),
            Mode::ReturnsGarbage => {
                usdc.transfer(&from, &this, &amount);
                return String::from_str(&env, "not shares").into_val(&env);
            }
            Mode::Reenters => {
                XebraArrivalClient::new(&env, &from).arrive(&Bytes::new(&env), &Bytes::new(&env));
            }
            Mode::BurnsBudget => {
                let big = Bytes::from_array(&env, &[0; 10_000]);
                for _ in 0..1_000_000 {
                    env.crypto().sha256(&big);
                }
            }
        }
        shares.into_val(&env)
    }
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

fn contract_id(a: &Address) -> [u8; 32] {
    match a.to_payload() {
        Some(AddressPayload::ContractIdHash(id)) => id.to_array(),
        _ => panic!("not a contract"),
    }
}

fn strkey(a: &Address) -> Vec<u8> {
    let s = a.to_string();
    let mut out = std::vec![0u8; s.len() as usize];
    s.copy_into_slice(&mut out);
    out
}

const XLM: i64 = 10_000_000;
/// The default message burns 100 USDC (6 decimals), which mints as this (7 decimals).
const MINTED: i128 = 1_000_000_000;
const FEE: i128 = 1_000_000;
const CAP: i128 = 10_000_000_000;

struct World {
    env: Env,
    arrival: XebraArrivalClient<'static>,
    usdc: Address,
    transmitter: Address,
    messenger: Address,
    vault: MockVaultClient<'static>,
    adapter: Address,
    fee_recipient: Address,
    next_key: core::cell::Cell<u8>,
}

impl World {
    fn new() -> World {
        Self::with(CAP, true)
    }

    fn with(max_action: i128, fee_recipient_can_receive: bool) -> World {
        let env = Env::default();
        let usdc = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let transmitter = env.register(MockTransmitter, (usdc.clone(),));
        let messenger = Address::generate(&env);
        let vault = env.register(MockVault, (usdc.clone(),));
        let adapter = env.register(DefindexAdapter, (vault.clone(), usdc.clone()));

        env.mock_all_auths();
        token::StellarAssetClient::new(&env, &usdc).set_admin(&transmitter);
        env.set_auths(&[]);

        let next_key = core::cell::Cell::new(1);
        let fee_recipient = new_account(&env, &usdc, &next_key, fee_recipient_can_receive);
        let arrival = env.register(
            XebraArrival,
            (
                fee_recipient.clone(),
                usdc.clone(),
                transmitter.clone(),
                messenger.clone(),
                max_action,
            ),
        );
        World {
            arrival: XebraArrivalClient::new(&env, &arrival),
            vault: MockVaultClient::new(&env, &vault),
            env,
            usdc,
            transmitter,
            messenger,
            adapter,
            fee_recipient,
            next_key,
        }
    }

    /// A `G...` account that exists and holds XLM, with or without a USDC trustline.
    fn account(&self, trustline: bool) -> Address {
        new_account(&self.env, &self.usdc, &self.next_key, trustline)
    }

    /// A `G...` address with no account behind it.
    fn no_account(&self) -> Address {
        let n = self.next_key.get();
        self.next_key.set(n + 1);
        g_address(&self.env, [n; 32])
    }

    fn trust(&self, who: &Address) {
        self.env.mock_all_auths();
        token::StellarAssetClient::new(&self.env, &self.usdc).trust(who);
        self.env.set_auths(&[]);
    }

    fn balance(&self, who: &Address) -> i128 {
        let client = token::Client::new(&self.env, &self.usdc);
        // A missing account or trustline has no balance to ask for.
        match client.try_balance(who) {
            Ok(Ok(b)) => b,
            _ => 0,
        }
    }

    fn mint(&self, to: &Address, amount: i128) {
        self.env.mock_all_auths();
        token::StellarAssetClient::new(&self.env, &self.usdc).mint(to, &amount);
        self.env.set_auths(&[]);
    }

    fn spec(&self) -> MessageSpec {
        MessageSpec::new(
            contract_id(&self.arrival.address),
            contract_id(&self.messenger),
        )
    }

    fn message(&self, hook: &Bytes) -> Bytes {
        self.spec().build(&self.env, hook)
    }

    fn ok(&self) -> Bytes {
        Bytes::from_slice(&self.env, b"ok")
    }

    /// A hook asking for a deposit through `adapter`.
    fn deposit_hook(&self, to: &Address, adapter: &Address, min_shares: i128, fee: i128) -> Bytes {
        let action = action_bytes(1, contract_id(adapter), min_shares, fee);
        hook_with_tail(&self.env, 0, &strkey(to), &action)
    }

    fn deliver_hook(&self, to: &Address, fee: i128) -> Bytes {
        hook_with_tail(&self.env, 0, &strkey(to), &action_bytes(0, [0; 32], 0, fee))
    }

    /// Submitted by nobody in particular: no authorisation at all.
    fn arrive(&self, message: &Bytes) -> Result<Receipt, Error> {
        match self.arrival.try_arrive(message, &self.ok()) {
            Ok(r) => Ok(r.expect("a receipt")),
            Err(Ok(e)) => Err(e),
            Err(Err(e)) => panic!("host failure: {e:?}"),
        }
    }

    fn bad_adapter(&self, mode: Mode) -> Address {
        self.env.register(BadAdapter, (self.usdc.clone(), mode))
    }

    fn nonce_used(&self, nonce: [u8; 32]) -> bool {
        let key = CircleKey::Used(BytesN::from_array(&self.env, &nonce));
        self.env.as_contract(&self.transmitter, || {
            self.env.storage().persistent().has(&key)
        })
    }

    /// The contract keeps nothing of an arrival.
    fn assert_empty(&self) {
        assert_eq!(self.balance(&self.arrival.address), 0);
        assert_eq!(self.balance(&self.adapter), 0);
        assert_eq!(self.vault.balance(&self.arrival.address), 0);
        assert_eq!(self.vault.balance(&self.adapter), 0);
    }
}

fn g_address(env: &Env, key: [u8; 32]) -> Address {
    let sc = xdr::ScAddress::Account(xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(
        xdr::Uint256(key),
    )));
    Address::try_from_val(env, &sc).unwrap()
}

fn new_account(env: &Env, usdc: &Address, next: &core::cell::Cell<u8>, trustline: bool) -> Address {
    let n = next.get();
    next.set(n + 1);
    let id = xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256([n; 32])));
    let key = std::rc::Rc::new(xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
        account_id: id.clone(),
    }));
    let entry = std::rc::Rc::new(xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: id,
            balance: 100 * XLM,
            flags: 0,
            home_domain: Default::default(),
            inflation_dest: None,
            num_sub_entries: 0,
            seq_num: xdr::SequenceNumber(0),
            thresholds: xdr::Thresholds([1; 4]),
            signers: xdr::VecM::default(),
            ext: xdr::AccountEntryExt::V0,
        }),
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    });
    env.host().add_ledger_entry(&key, &entry, None).unwrap();
    let address = g_address(env, [n; 32]);
    if trustline {
        env.mock_all_auths();
        token::StellarAssetClient::new(env, usdc).trust(&address);
        env.set_auths(&[]);
    }
    address
}

fn receipt(outcome: Symbol, amount: i128, fee: i128, shares: i128) -> Receipt {
    Receipt {
        outcome,
        amount,
        fee,
        shares,
    }
}

const DEPOSITED: Symbol = symbol_short!("deposited");
const DELIVERED: Symbol = symbol_short!("delivered");
const FALLBACK: Symbol = symbol_short!("fallback");

// ---------------------------------------------------------------------------
// Arrivals that work
// ---------------------------------------------------------------------------

#[test]
fn a_deposit_gives_the_beneficiary_shares_in_the_same_transaction() {
    let w = World::new();
    let to = w.account(true);
    let shares = MINTED - FEE;
    let got = w.arrive(&w.message(&w.deposit_hook(&to, &w.adapter, shares, FEE)));

    assert_eq!(got, Ok(receipt(DEPOSITED, MINTED, FEE, shares)));
    // Read before anything else: `events` holds the last invocation only.
    let events = w.env.events().all().filter_by_contract(&w.arrival.address);
    assert_eq!(
        events,
        [Arrived {
            beneficiary: to.clone(),
            nonce: bytes32(&w.env, [7; 32]),
            outcome: DEPOSITED,
            amount: MINTED,
            fee: FEE,
            shares,
            source_domain: DOMAIN_ARC,
            adapter: Some(w.adapter.clone()),
        }
        .to_xdr(&w.env, &w.arrival.address)]
    );
    assert!(w.env.auths().is_empty(), "arrive needs nobody's signature");
    assert_eq!(w.vault.balance(&to), shares);
    assert_eq!(w.balance(&w.fee_recipient), FEE);
    assert_eq!(w.balance(&to), 0);
    w.assert_empty();
}

#[test]
fn shares_reach_a_beneficiary_with_no_trustline_or_no_account_at_all() {
    for to_of in [
        (|w: &World| w.account(false)) as fn(&World) -> Address,
        |w| w.no_account(),
        |w| Address::generate(&w.env),
    ] {
        let w = World::new();
        let to = to_of(&w);
        let got = w.arrive(&w.message(&w.deposit_hook(&to, &w.adapter, 0, FEE)));
        assert_eq!(got.unwrap().outcome, DEPOSITED);
        assert_eq!(w.vault.balance(&to), MINTED - FEE);
        w.assert_empty();
    }
}

#[test]
fn a_deliver_hook_sends_plain_usdc_less_the_fee() {
    let w = World::new();
    let to = w.account(true);
    let got = w.arrive(&w.message(&w.deliver_hook(&to, FEE)));
    assert_eq!(got, Ok(receipt(DELIVERED, MINTED, FEE, 0)));
    assert_eq!(w.balance(&to), MINTED - FEE);
    assert_eq!(w.balance(&w.fee_recipient), FEE);
    w.assert_empty();
}

#[test]
fn a_contract_beneficiary_needs_no_trustline() {
    let w = World::new();
    let to = Address::generate(&w.env);
    w.arrive(&w.message(&w.deliver_hook(&to, FEE))).unwrap();
    assert_eq!(w.balance(&to), MINTED - FEE);
}

#[test]
fn an_m_address_gets_plain_usdc_even_if_a_deposit_was_asked_for() {
    let w = World::new();
    let to = w.account(true);
    let g = std::string::String::from_utf8(strkey(&to)).unwrap();
    let key = stellar_strkey::ed25519::PublicKey::from_string(&g)
        .unwrap()
        .0;
    let muxed = std::format!(
        "{}",
        stellar_strkey::ed25519::MuxedAccount {
            ed25519: key,
            id: 4321
        }
    );
    let action = action_bytes(1, contract_id(&w.adapter), 0, FEE);
    let got = w.arrive(&w.message(&hook_with_tail(&w.env, 0, muxed.as_bytes(), &action)));

    assert_eq!(got, Ok(receipt(FALLBACK, MINTED, FEE, 0)));
    assert_eq!(w.balance(&to), MINTED - FEE);
    assert_eq!(w.vault.total_supply(), 0);
}

#[test]
fn a_fast_transfer_counts_what_was_minted_not_what_was_burned() {
    let w = World::new();
    let to = w.account(true);
    let mut spec = w.spec();
    spec.fee_executed = 13_000; // Circle's 0.013 USDC
    let got = w.arrive(&spec.build(&w.env, &w.deliver_hook(&to, 0)));
    assert_eq!(got.unwrap().amount, MINTED - 130_000);
    assert_eq!(w.balance(&to), MINTED - 130_000);
}

// ---------------------------------------------------------------------------
// The failure table: everything here still delivers
// ---------------------------------------------------------------------------

#[test]
fn an_impossible_minimum_delivers_plain_usdc_in_the_same_transaction() {
    let w = World::new();
    let to = w.account(true);
    let got = w.arrive(&w.message(&w.deposit_hook(&to, &w.adapter, i128::MAX, FEE)));
    assert_eq!(got, Ok(receipt(FALLBACK, MINTED, FEE, 0)));
    assert_eq!(w.balance(&to), MINTED - FEE);
    assert_eq!(w.vault.total_supply(), 0);
    w.assert_empty();
}

#[test]
fn a_vault_or_adapter_that_fails_in_any_way_delivers_plain_usdc() {
    for mode in [
        Mode::Panics,
        Mode::Errors,
        Mode::PullsThenPanics,
        Mode::TakesHalf,
        Mode::TakesTooMuch,
        Mode::TakesTwice,
        Mode::SendsElsewhere,
        Mode::Reenters,
        Mode::TakesNothing,
    ] {
        let w = World::new();
        // Money already sitting in the contract must not help an adapter take more.
        w.mint(&w.arrival.address, 5 * MINTED);
        let to = w.account(true);
        let adapter = w.bad_adapter(mode);
        let got = w.arrive(&w.message(&w.deposit_hook(&to, &adapter, 0, FEE)));
        assert_eq!(got, Ok(receipt(FALLBACK, MINTED, FEE, 0)), "{mode:?}");
        assert_eq!(w.balance(&to), MINTED - FEE, "{mode:?}");
        assert_eq!(w.balance(&adapter), 0, "{mode:?}");
        assert_eq!(w.balance(&w.arrival.address), 5 * MINTED, "{mode:?}");
    }
}

#[test]
fn an_adapter_that_is_not_one_delivers_plain_usdc() {
    let w = World::new();
    let nothing = Address::generate(&w.env);
    for (nonce, adapter) in [
        nothing,
        w.usdc.clone(),
        w.arrival.address.clone(),
        w.vault.address.clone(),
    ]
    .into_iter()
    .enumerate()
    {
        let to = w.account(true);
        let mut spec = w.spec();
        spec.nonce = [nonce as u8 + 1; 32];
        let got = w.arrive(&spec.build(&w.env, &w.deposit_hook(&to, &adapter, 0, FEE)));
        assert_eq!(got.unwrap().outcome, FALLBACK, "adapter {nonce}");
        assert_eq!(w.balance(&to), MINTED - FEE, "adapter {nonce}");
    }
}

#[test]
fn usdc_an_adapter_gives_back_goes_on_to_the_beneficiary() {
    let w = World::new();
    let to = w.account(true);
    let adapter = w.bad_adapter(Mode::GivesHalfBack);
    let got = w.arrive(&w.message(&w.deposit_hook(&to, &adapter, 0, FEE)));
    let net = MINTED - FEE;
    assert_eq!(got, Ok(receipt(DEPOSITED, MINTED, FEE, 1)));
    assert_eq!(w.balance(&adapter), net - net / 2);
    assert_eq!(w.balance(&to), net / 2);
    assert_eq!(w.balance(&w.arrival.address), 0);
}

#[test]
fn an_adapter_that_answers_nonsense_after_taking_the_money_cannot_lock_the_transfer() {
    // The adapter named in the signed hook got the money, as signed. What matters is that the
    // message is still completed and nothing is left here.
    let w = World::new();
    let to = w.account(true);
    let adapter = w.bad_adapter(Mode::ReturnsGarbage);
    let got = w.arrive(&w.message(&w.deposit_hook(&to, &adapter, 0, FEE)));
    assert_eq!(got, Ok(receipt(DEPOSITED, MINTED, FEE, 0)));
    assert_eq!(w.balance(&adapter), MINTED - FEE);
    w.assert_empty();
}

#[test]
fn unreadable_or_unknown_action_bytes_deliver_plain_usdc_with_no_fee() {
    let good_adapter = |w: &World| action_bytes(1, contract_id(&w.adapter), 0, FEE);
    let cases: [fn(&World, &[u8]) -> (u32, Vec<u8>); 5] = [
        |_, _| (0, Vec::new()),
        |_, good| (0, good[..40].to_vec()),
        |_, good| (9, good.to_vec()),
        |w, _| (0, action_bytes(7, contract_id(&w.adapter), 0, FEE)),
        |w, _| (0, action_bytes(1, contract_id(&w.adapter), 0, -1)),
    ];
    for (i, case) in cases.iter().enumerate() {
        let w = World::new();
        let to = w.account(true);
        let (version, tail) = case(&w, &good_adapter(&w));
        let got = w.arrive(&w.message(&hook_with_tail(&w.env, version, &strkey(&to), &tail)));
        assert_eq!(got, Ok(receipt(DELIVERED, MINTED, 0, 0)), "case {i}");
        assert_eq!(w.balance(&to), MINTED, "case {i}");
        assert_eq!(w.balance(&w.fee_recipient), 0, "case {i}");
    }
}

#[test]
fn over_the_cap_delivers_plain_usdc_and_a_cap_of_zero_switches_deposits_off() {
    for cap in [0, MINTED - FEE - 1] {
        let w = World::with(cap, true);
        let to = w.account(true);
        let got = w.arrive(&w.message(&w.deposit_hook(&to, &w.adapter, 0, FEE)));
        assert_eq!(got, Ok(receipt(FALLBACK, MINTED, FEE, 0)), "cap {cap}");
        assert_eq!(w.balance(&to), MINTED - FEE, "cap {cap}");
    }
    // At the cap exactly, it deposits.
    let w = World::with(MINTED - FEE, true);
    let to = w.account(true);
    let got = w.arrive(&w.message(&w.deposit_hook(&to, &w.adapter, 0, FEE)));
    assert_eq!(got.unwrap().outcome, DEPOSITED);
}

#[test]
fn a_very_large_transfer_is_never_refused() {
    let w = World::with(CAP, true);
    let to = w.account(true);
    let mut spec = w.spec();
    spec.amount = 500_000_000_000_000; // 500 million USDC
    let got = w.arrive(&spec.build(&w.env, &w.deposit_hook(&to, &w.adapter, 0, FEE)));
    assert_eq!(got.unwrap().outcome, FALLBACK);
    assert_eq!(w.balance(&to), 5_000_000_000_000_000 - FEE);
}

#[test]
fn a_fee_is_taken_only_up_to_a_tenth_of_the_amount() {
    for (fee, taken) in [
        (0, 0),
        (MINTED / 10, MINTED / 10),
        (MINTED / 10 + 1, 0),
        (MINTED, 0),
        (i128::MAX, 0),
    ] {
        let w = World::new();
        let to = w.account(true);
        let got = w.arrive(&w.message(&w.deliver_hook(&to, fee)));
        assert_eq!(got, Ok(receipt(DELIVERED, MINTED, taken, 0)), "fee {fee}");
        assert_eq!(w.balance(&to), MINTED - taken, "fee {fee}");
    }
}

#[test]
fn a_fee_that_cannot_be_paid_is_dropped() {
    let w = World::with(CAP, false);
    let to = w.account(true);
    let got = w.arrive(&w.message(&w.deliver_hook(&to, FEE)));
    assert_eq!(got, Ok(receipt(DELIVERED, MINTED, 0, 0)));
    assert_eq!(w.balance(&to), MINTED);

    let w = World::with(CAP, false);
    let to = w.account(true);
    let got = w.arrive(&w.message(&w.deposit_hook(&to, &w.adapter, 0, FEE)));
    assert_eq!(got, Ok(receipt(DEPOSITED, MINTED, 0, MINTED)));
    assert_eq!(w.vault.balance(&to), MINTED);
}

// ---------------------------------------------------------------------------
// The one reason to fail after the mint
// ---------------------------------------------------------------------------

#[test]
fn a_beneficiary_who_cannot_receive_usdc_loses_nothing_and_can_retry() {
    for hook_of in [
        (|w: &World, to: &Address| w.deliver_hook(to, FEE)) as fn(&World, &Address) -> Bytes,
        |w, to| w.deposit_hook(to, &w.adapter, i128::MAX, FEE),
    ] {
        let w = World::new();
        let to = w.account(false);
        let message = w.message(&hook_of(&w, &to));

        assert_eq!(w.arrive(&message), Err(Error::CannotReceive));
        assert!(!w.nonce_used([7; 32]), "nothing was minted");
        assert_eq!(w.balance(&w.fee_recipient), 0, "no fee either");
        w.assert_empty();

        w.trust(&to);
        assert!(w.arrive(&message).is_ok());
        assert_eq!(w.balance(&to), MINTED - FEE);
    }
}

#[test]
fn a_beneficiary_with_no_account_cannot_receive_plain_usdc() {
    let w = World::new();
    let to = w.no_account();
    assert_eq!(
        w.arrive(&w.message(&w.deliver_hook(&to, FEE))),
        Err(Error::CannotReceive)
    );
    assert!(!w.nonce_used([7; 32]));
}

// ---------------------------------------------------------------------------
// Refused before anything is minted
// ---------------------------------------------------------------------------

#[test]
fn a_message_that_is_not_for_this_contract_is_refused() {
    let w = World::new();
    let to = w.account(true);
    let hook = w.deliver_hook(&to, FEE);
    let cases: [(fn(&mut MessageSpec), Error); 4] = [
        (|s| s.mint_recipient = [1; 32], Error::WrongMintRecipient),
        (
            |s| s.destination_caller = [1; 32],
            Error::WrongDestinationCaller,
        ),
        (|s| s.recipient = [1; 32], Error::WrongRecipient),
        (|s| s.destination_domain = 6, Error::WrongDestinationDomain),
    ];
    for (change, expected) in cases {
        let mut spec = w.spec();
        change(&mut spec);
        assert_eq!(w.arrive(&spec.build(&w.env, &hook)), Err(expected));
    }
    assert!(!w.nonce_used([7; 32]));
}

#[test]
fn a_beneficiary_that_could_never_be_paid_is_refused() {
    let w = World::new();
    for to in [w.arrival.address.clone(), w.usdc.clone()] {
        assert_eq!(
            w.arrive(&w.message(&w.deliver_hook(&to, FEE))),
            Err(Error::BadBeneficiary)
        );
    }
    let garbage = hook_with_tail(&w.env, 0, &[b'G'; 56], &[]);
    assert!(w.arrival.try_arrive(&w.message(&garbage), &w.ok()).is_err());
    assert!(!w.nonce_used([7; 32]));
}

#[test]
fn a_stranger_cannot_take_the_message_to_the_transmitter() {
    let w = World::new();
    let to = w.account(true);
    let message = w.message(&w.deposit_hook(&to, &w.adapter, 0, FEE));
    let stranger = Address::generate(&w.env);
    w.env.mock_all_auths();
    let direct = MockTransmitterClient::new(&w.env, &w.transmitter).try_receive_message(
        &stranger,
        &message,
        &w.ok(),
    );
    w.env.set_auths(&[]);
    assert_eq!(
        direct.err(),
        Some(Ok(soroban_sdk::Error::from_contract_error(6906)))
    );
    assert!(w.arrive(&message).is_ok());
}

#[test]
fn a_message_completes_once() {
    let w = World::new();
    let to = w.account(true);
    let message = w.message(&w.deliver_hook(&to, FEE));
    w.arrive(&message).unwrap();
    assert!(w.arrival.try_arrive(&message, &w.ok()).is_err());
    assert_eq!(w.balance(&to), MINTED - FEE);
}

#[test]
fn a_bad_attestation_is_refused() {
    let w = World::new();
    let to = w.account(true);
    let message = w.message(&w.deliver_hook(&to, FEE));
    let res = w
        .arrival
        .try_arrive(&message, &Bytes::from_slice(&w.env, b"forged"));
    assert!(res.is_err());
}

#[test]
fn a_message_that_mints_nothing_is_refused_and_not_used_up() {
    for (burned, circle_fee) in [(0, 0), (1_000_000, 1_000_000)] {
        let w = World::new();
        let to = w.account(true);
        let mut spec = w.spec();
        spec.amount = burned;
        spec.fee_executed = circle_fee;
        let message = spec.build(&w.env, &w.deposit_hook(&to, &w.adapter, 0, FEE));

        assert_eq!(w.arrive(&message), Err(Error::NothingMinted));
        assert!(!w.nonce_used([7; 32]));
    }
}

#[test]
fn arrive_works_when_another_contract_makes_the_call() {
    // One contract in between, needing nobody's signature. This says nothing about many of them:
    // a long enough chain can push the deposit over the call-depth limit (see the README).
    let w = World::new();
    let to = w.account(true);
    let message = w.message(&w.deposit_hook(&to, &w.adapter, 0, FEE));
    let forwarder = w.env.register(Forwarder, ());

    let got =
        ForwarderClient::new(&w.env, &forwarder).forward(&w.arrival.address, &message, &w.ok());

    assert_eq!(got, receipt(DEPOSITED, MINTED, FEE, MINTED - FEE));
    assert_eq!(w.vault.balance(&to), MINTED - FEE);
    assert_eq!(w.balance(&forwarder), 0);
    w.assert_empty();
}

// ---------------------------------------------------------------------------
// Submitters who try to choose the outcome, and the beneficiary's way out
// ---------------------------------------------------------------------------

/// Submits `arrive` and survives the SDK test harness, which panics rather than returning when the
/// budget runs out. The budget is lifted again before returning, so state can be read.
fn arrive_on_a_budget(w: &World, message: &Bytes) {
    let attestation = w.ok();
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = w.arrival.try_arrive(message, &attestation);
    }));
    w.env.cost_estimate().budget().reset_unlimited();
}

#[test]
fn starving_the_budget_fails_the_whole_call_instead_of_falling_back() {
    let mut deposited = 0;
    let mut failed = 0;
    for step in 1..80u64 {
        let w = World::new();
        let to = w.account(true);
        let message = w.message(&w.deposit_hook(&to, &w.adapter, 0, FEE));
        w.env
            .cost_estimate()
            .budget()
            .reset_limits(step * 100_000, 100_000_000);
        arrive_on_a_budget(&w, &message);

        // Either the whole deposit happened or nothing did. Never plain USDC.
        assert_eq!(w.balance(&to), 0, "budget step {step}");
        w.assert_empty();
        if w.nonce_used([7; 32]) {
            assert_eq!(w.vault.balance(&to), MINTED - FEE, "budget step {step}");
            deposited += 1;
        } else {
            assert_eq!(w.vault.total_supply(), 0, "budget step {step}");
            failed += 1;
        }
    }
    assert!(deposited > 0 && failed > 0, "{deposited} / {failed}");
}

#[test]
fn an_adapter_that_cannot_be_run_blocks_arrive_and_a_stranger_cannot_skip_it() {
    let w = World::new();
    let to = w.account(true);
    let adapter = w.bad_adapter(Mode::BurnsBudget);
    let message = w.message(&w.deposit_hook(&to, &adapter, 0, FEE));
    let attestation = w.ok();

    // Running out of budget cannot be caught, so there is no fallback: the whole call fails.
    arrive_on_a_budget(&w, &message);
    assert!(!w.nonce_used([7; 32]));
    assert_eq!(w.balance(&to), 0);

    let stranger = Address::generate(&w.env);
    w.env.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &w.arrival.address,
            fn_name: "arrive_plain",
            args: (message.clone(), attestation.clone()).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.arrival.try_arrive_plain(&message, &attestation).is_err());
    assert!(!w.nonce_used([7; 32]));
}

#[test]
fn the_beneficiary_can_take_plain_usdc_instead_of_the_deposit() {
    let w = World::new();
    let to = w.account(true);
    let adapter = w.bad_adapter(Mode::BurnsBudget);
    let message = w.message(&w.deposit_hook(&to, &adapter, 0, FEE));

    w.env.mock_all_auths();
    let got = w.arrival.arrive_plain(&message, &w.ok());
    let auths = w.env.auths();
    w.env.set_auths(&[]);

    assert_eq!(got, receipt(FALLBACK, MINTED, FEE, 0));
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, to);
    assert!(matches!(
        &auths[0].1.function,
        AuthorizedFunction::Contract((c, f, _))
            if *c == w.arrival.address && *f == Symbol::new(&w.env, "arrive_plain")
    ));
    assert_eq!(w.balance(&to), MINTED - FEE);
}

// ---------------------------------------------------------------------------
// Money that did not come through `arrive`, and rent
// ---------------------------------------------------------------------------

#[test]
fn strays_are_never_part_of_an_arrival() {
    let w = World::new();
    w.mint(&w.arrival.address, 12345);
    let to = w.account(true);
    w.arrive(&w.message(&w.deliver_hook(&to, FEE))).unwrap();
    assert_eq!(w.balance(&w.arrival.address), 12345);
    assert_eq!(w.balance(&to), MINTED - FEE);
}

/// Every signature is granted here, so a refusal means there is no such function.
#[test]
fn nobody_can_move_what_the_contract_holds() {
    let w = World::new();
    w.mint(&w.arrival.address, 12345);
    let back = w.account(true);
    w.env.mock_all_auths();
    let res = w.env.try_invoke_contract::<(), soroban_sdk::Error>(
        &w.arrival.address,
        &Symbol::new(&w.env, "rescue"),
        (w.usdc.clone(), back.clone(), 12345i128).into_val(&w.env),
    );
    w.env.set_auths(&[]);
    assert!(res.is_err());
    assert_eq!(w.balance(&w.arrival.address), 12345);
}

#[test]
fn a_burn_naming_no_caller_completed_directly_is_stuck_for_good() {
    // Our builder never makes such a burn, but anyone can make one by hand. It is the only guard.
    let w = World::new();
    let to = w.account(true);
    let mut spec = w.spec();
    spec.destination_caller = [0; 32];
    let message = spec.build(&w.env, &w.deliver_hook(&to, FEE));
    let stranger = Address::generate(&w.env);

    w.env.mock_all_auths();
    MockTransmitterClient::new(&w.env, &w.transmitter).receive_message(
        &stranger,
        &message,
        &w.ok(),
    );
    w.env.set_auths(&[]);

    assert!(w.arrival.try_arrive(&message, &w.ok()).is_err());
    assert_eq!(w.balance(&w.arrival.address), MINTED);
    assert_eq!(w.balance(&to), 0);
}

#[test]
fn arrive_never_pays_rent_for_the_contract() {
    let w = World::new();
    let to = w.account(true);
    let ttl = || {
        w.env
            .deployer()
            .get_contract_instance_ttl(&w.arrival.address)
    };
    let start = ttl();
    // Close to expiry, where a contract that extends itself would.
    w.env.ledger().with_mut(|l| l.sequence_number += start - 10);
    w.arrive(&w.message(&w.deliver_hook(&to, FEE))).unwrap();
    assert_eq!(ttl(), 10);
}

#[test]
fn the_configuration_is_fixed_and_readable() {
    let w = World::new();
    let c = w.arrival.config();
    assert_eq!(c.fee_recipient, w.fee_recipient);
    assert_eq!(c.usdc, w.usdc);
    assert_eq!(c.message_transmitter, w.transmitter);
    assert_eq!(c.token_messenger_minter, w.messenger);
    assert_eq!(c.max_action, CAP);
}

#[test]
#[should_panic]
fn a_negative_cap_is_refused_at_deploy() {
    World::with(-1, true);
}

// ---------------------------------------------------------------------------
// The rule, over random input
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
enum To {
    Trusting,
    NoTrustline,
    NoAccount,
    Contract,
}

fn any_to() -> impl Strategy<Value = To> {
    prop_oneof![
        Just(To::Trusting),
        Just(To::NoTrustline),
        Just(To::NoAccount),
        Just(To::Contract),
    ]
}

fn any_mode() -> impl Strategy<Value = Mode> {
    prop_oneof![
        Just(Mode::Panics),
        Just(Mode::Errors),
        Just(Mode::PullsThenPanics),
        Just(Mode::TakesNothing),
        Just(Mode::TakesHalf),
        Just(Mode::GivesHalfBack),
        Just(Mode::TakesTooMuch),
        Just(Mode::TakesTwice),
        Just(Mode::SendsElsewhere),
        Just(Mode::ReturnsGarbage),
        Just(Mode::Reenters),
    ]
}

/// What follows the beneficiary in the hook.
#[derive(Debug, Clone)]
enum Tail {
    Garbage(u32, Vec<u8>),
    Deliver { fee: i128 },
    Vault { min_shares: i128, fee: i128 },
    Bad { mode: Mode, fee: i128 },
    Nowhere { adapter: [u8; 32], fee: i128 },
}

fn any_amount() -> impl Strategy<Value = i128> {
    prop_oneof![
        Just(0i128),
        0..2_000_000_000i128,
        Just(i128::MAX),
        any::<i128>(),
    ]
}

fn any_tail() -> impl Strategy<Value = Tail> {
    prop_oneof![
        (
            prop_oneof![Just(0u32), any::<u32>()],
            proptest::collection::vec(any::<u8>(), 0..100)
        )
            .prop_map(|(v, t)| Tail::Garbage(v, t)),
        any_amount().prop_map(|fee| Tail::Deliver { fee }),
        (any_amount(), any_amount()).prop_map(|(min_shares, fee)| Tail::Vault { min_shares, fee }),
        (any_mode(), any_amount()).prop_map(|(mode, fee)| Tail::Bad { mode, fee }),
        (any::<[u8; 32]>(), any_amount()).prop_map(|(adapter, fee)| Tail::Nowhere { adapter, fee }),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(400))]

    /// Whatever the hook says after the beneficiary, and whatever the adapter does: the message
    /// completes, or the beneficiary could not have received USDC and nothing was minted.
    #[test]
    fn never_reverts_after_mint_unless_the_beneficiary_cannot_receive(
        to in any_to(),
        tail in any_tail(),
        burned in 1u128..2_000_000_000,
        cap in prop_oneof![Just(0i128), Just(CAP), 0..CAP],
        fee_recipient_can_receive in any::<bool>(),
    ) {
        let w = World::with(cap, fee_recipient_can_receive);
        let beneficiary = match to {
            To::Trusting => w.account(true),
            To::NoTrustline => w.account(false),
            To::NoAccount => w.no_account(),
            To::Contract => Address::generate(&w.env),
        };
        let (version, bytes, adapter) = match tail {
            Tail::Garbage(v, t) => (v, t, None),
            Tail::Deliver { fee } => (0, action_bytes(0, [0; 32], 0, fee), None),
            Tail::Vault { min_shares, fee } => (
                0,
                action_bytes(1, contract_id(&w.adapter), min_shares, fee),
                Some(w.adapter.clone()),
            ),
            Tail::Bad { mode, fee } => {
                let a = w.bad_adapter(mode);
                (0, action_bytes(1, contract_id(&a), 0, fee), Some(a))
            }
            Tail::Nowhere { adapter, fee } => (0, action_bytes(1, adapter, 0, fee), None),
        };
        let mut spec = w.spec();
        spec.amount = burned;
        let message = spec.build(
            &w.env,
            &hook_with_tail(&w.env, version, &strkey(&beneficiary), &bytes),
        );
        let minted = burned as i128 * 10;

        match w.arrive(&message) {
            Ok(r) => {
                prop_assert_eq!(r.amount, minted);
                prop_assert!(r.fee >= 0 && r.fee <= minted / 10);
                prop_assert_eq!(w.balance(&w.arrival.address), 0);
                // Every unit is with the fee recipient, the beneficiary, or what was signed for.
                let held = w.balance(&w.vault.address)
                    + adapter.map_or(0, |a| w.balance(&a));
                prop_assert_eq!(w.balance(&w.fee_recipient) + w.balance(&beneficiary) + held, minted);
            }
            Err(e) => {
                prop_assert_eq!(e, Error::CannotReceive);
                prop_assert!(matches!(to, To::NoTrustline | To::NoAccount));
                prop_assert!(!w.nonce_used([7; 32]));
            }
        }
    }
}
