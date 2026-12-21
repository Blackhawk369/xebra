//! XebraArrival: receives a CCTP V2 transfer on Stellar and acts on it in the same transaction.
//!
//! A burn on another chain names this contract as both `mintRecipient` and `destinationCaller`, so
//! nobody else can complete it. [`XebraArrival::arrive`] is that completion, and anyone may submit
//! it: everything that decides where the money goes is in the hook the user signed on the source
//! chain (see `parse.rs`) and Circle attested. In one transaction it
//!
//! 1. checks the message, and calls Circle's MessageTransmitter, which mints USDC here;
//! 2. pays the fee named in the hook;
//! 3. if the hook asks for it, lets the hook's adapter pull the rest and deposit it for the
//!    beneficiary. Otherwise sends the beneficiary plain USDC.
//!
//! **A deposit happens or nothing does.** There is no `try` around it: if the adapter or vault fails,
//! gives fewer than `min_shares`, takes less or gives some back, or answers with no share count, the
//! whole transaction rolls back, the mint included, and the CCTP message stays unused. Submit it
//! again later, or the beneficiary signs [`XebraArrival::arrive_plain`] to take plain USDC instead.
//! Nobody else can make that choice. **A contract beneficiary that cannot sign has no plain exit, so
//! if its deposit keeps failing the transfer is stuck.**
//!
//! Without a signature, plain USDC is delivered only where the signed message or the fixed
//! configuration says so: no deposit in the hook, an amount over `max_action`, deposits switched
//! off, or an `M` beneficiary. The submitter decides none of these.
//!
//! **CCTP has no refund.** A burn that names this contract as `destinationCaller` can only ever be
//! completed here, so a revert means "not delivered yet", never "money returned". Every revert after
//! the mint undoes the mint too.
//!
//! No admin, no upgrade and no settings: no address has any power over this contract. An arrival
//! leaves nothing here, and nothing that is here any other way can ever be moved. **That includes a
//! wrongly built transfer:** a burn that named no `destinationCaller` can be completed by anyone
//! directly at the MessageTransmitter, which mints into this contract without running `arrive`, and
//! that USDC is stuck for good. The only guard is whoever builds the burn naming this contract as
//! `destinationCaller`. No call by a user extends the contract's own TTL.
#![no_std]

mod parse;

#[cfg(test)]
mod parse_test;
#[cfg(test)]
mod test;
#[cfg(test)]
mod testkit;

use soroban_sdk::{
    address_payload::AddressPayload,
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short, token, vec, Address, Bytes, BytesN, Env, IntoVal, MuxedAddress,
    Symbol,
};

use parse::{parse_hook, parse_message, Action, Kind};

/// The most the hook's fee may be, as a divisor of the amount minted: a tenth, the same bound the
/// outbound wrapper puts on Circle's fee. A larger figure is a mistake, and no fee is taken.
const FEE_CAP_DIVISOR: i128 = 10;

const DEPOSITED: Symbol = symbol_short!("deposited");
const DELIVERED: Symbol = symbol_short!("delivered");
const FALLBACK: Symbol = symbol_short!("fallback");

#[contracttype]
pub enum DataKey {
    Config,
}

/// Circle's MessageTransmitter. It refuses any caller but the `destinationCaller` a message names,
/// and calls TokenMessengerMinter, which mints to the message's `mintRecipient`.
#[contractclient(name = "MessageTransmitterClient")]
pub trait MessageTransmitter {
    fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool;
}

/// What a hook's adapter must implement: pull `amount` USDC from `from`, put it to work for
/// `beneficiary`, and fail unless the beneficiary gets at least `min_shares`.
#[contractclient(name = "AdapterClient")]
pub trait Adapter {
    fn deposit(
        env: Env,
        from: Address,
        beneficiary: Address,
        amount: i128,
        min_shares: i128,
    ) -> i128;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The message is shorter than a CCTP V2 burn message.
    BadMessage = 1,
    /// Message or burn body version is not CCTP V2.
    WrongVersion = 2,
    /// The message is not addressed to Circle's TokenMessengerMinter.
    WrongRecipient = 3,
    /// The burn does not mint to this contract.
    WrongMintRecipient = 4,
    /// Another account is named as the only one allowed to complete the message.
    WrongDestinationCaller = 5,
    /// The message is for another chain.
    WrongDestinationDomain = 6,
    /// The hook does not hold a beneficiary address.
    BadHook = 7,
    /// The beneficiary is an address that can never be paid.
    BadBeneficiary = 8,
    /// The beneficiary cannot receive USDC yet (no account or trustline). Nothing was minted:
    /// add the trustline and submit the same message again.
    CannotReceive = 9,
    /// Refused at deploy: a negative cap, or a Circle or fee address that cannot work.
    BadConfig = 10,
    /// The message completed but added no USDC here. Nothing was used up.
    NothingMinted = 11,
    /// The adapter did not take exactly the amount, or reported too few shares. Nothing was minted.
    DepositFailed = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub fee_recipient: Address,
    pub usdc: Address,
    pub message_transmitter: Address,
    pub token_messenger_minter: Address,
    /// The largest amount (7-decimal USDC) that is ever handed to an adapter. Above it the
    /// beneficiary gets plain USDC. Zero switches deposits off.
    pub max_action: i128,
}

/// What `arrive` returns, so a submitter can simulate it and see the fee before paying to send it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    /// `deposited`, `delivered` (no deposit was asked for) or `fallback` (one was, and plain USDC
    /// was delivered: the beneficiary asked, or the message or configuration rules a deposit out).
    pub outcome: Symbol,
    /// USDC minted by this message.
    pub amount: i128,
    /// USDC paid to the fee recipient.
    pub fee: i128,
    /// Vault shares reported by the adapter. Zero unless `deposited`.
    pub shares: i128,
}

/// Topics: `arrived`, beneficiary, nonce.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Arrived {
    #[topic]
    pub beneficiary: Address,
    #[topic]
    pub nonce: BytesN<32>,
    pub outcome: Symbol,
    pub amount: i128,
    pub fee: i128,
    pub shares: i128,
    pub source_domain: u32,
    /// The adapter the hook asked for, when it asked for a deposit.
    pub adapter: Option<Address>,
}

#[contract]
pub struct XebraArrival;

#[contractimpl]
impl XebraArrival {
    pub fn __constructor(
        env: Env,
        fee_recipient: Address,
        usdc: Address,
        message_transmitter: Address,
        token_messenger_minter: Address,
        max_action: i128,
    ) {
        if max_action < 0 || fee_recipient == env.current_contract_address() {
            panic_with_error!(&env, Error::BadConfig);
        }
        contract_id(&env, &token_messenger_minter);
        env.storage().instance().set(
            &DataKey::Config,
            &Config {
                fee_recipient,
                usdc,
                message_transmitter,
                token_messenger_minter,
                max_action,
            },
        );
    }

    /// Completes a transfer. No signature is needed from anyone.
    ///
    /// Fails, minting nothing, if the message is not for this contract, is already completed, or
    /// the beneficiary cannot receive USDC ([`Error::CannotReceive`]).
    pub fn arrive(env: Env, message: Bytes, attestation: Bytes) -> Result<Receipt, Error> {
        complete(&env, message, attestation, false)
    }

    /// The same, but the deposit is skipped and the USDC delivered as it is. Needs the
    /// beneficiary's signature: nobody else can make that choice for them.
    pub fn arrive_plain(env: Env, message: Bytes, attestation: Bytes) -> Result<Receipt, Error> {
        complete(&env, message, attestation, true)
    }

    pub fn config(env: Env) -> Config {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .expect("set at deploy")
    }
}

fn complete(env: &Env, message: Bytes, attestation: Bytes, plain: bool) -> Result<Receipt, Error> {
    let config = XebraArrival::config(env.clone());
    let this = env.current_contract_address();

    // Everything that can refuse the message is read before anything is minted.
    let parsed = parse_message(
        env,
        &message,
        &contract_id(env, &this),
        &contract_id(env, &config.token_messenger_minter),
    )?;
    let hook = parse_hook(env, &parsed.hook)?;
    let beneficiary = MuxedAddress::from_string_bytes(&hook.strkey);
    let to = beneficiary.address();
    if to == this || to == config.usdc {
        return Err(Error::BadBeneficiary);
    }
    if plain {
        to.require_auth();
    }

    // What arrived is what the balance grew by, so strays are never swept into a delivery.
    let usdc = token::Client::new(env, &config.usdc);
    let before = usdc.balance(&this);
    MessageTransmitterClient::new(env, &config.message_transmitter).receive_message(
        &this,
        &message,
        &attestation,
    );
    let amount = usdc.balance(&this) - before;
    // Nothing came, so there is nothing to deliver: undo, and leave the message unused.
    if amount <= 0 {
        return Err(Error::NothingMinted);
    }

    let fee = pay_fee(env, &usdc, &config, hook.action.as_ref(), amount);
    let net = amount - fee;

    let mut outcome = DELIVERED;
    let mut shares = 0;
    let mut adapter = None;
    if let Some(action) = hook.action.filter(|a| a.kind == Kind::Deposit) {
        let address = AddressPayload::ContractIdHash(action.adapter).to_address(env);
        // An M address is a memo on somebody else's account (usually an exchange): shares sent
        // there would be lost to the person meant to have them.
        if !plain && beneficiary.id().is_none() && net <= config.max_action {
            shares = deposit(env, &config.usdc, &address, &to, net, action.min_shares);
            // Judged by the money as well as the answer.
            if usdc.balance(&this) != before || shares <= 0 || shares < action.min_shares {
                return Err(Error::DepositFailed);
            }
            outcome = DEPOSITED;
        } else {
            outcome = FALLBACK;
        }
        adapter = Some(address);
    }

    let left = usdc.balance(&this) - before;
    if left > 0 && !matches!(usdc.try_transfer(&this, &beneficiary, &left), Ok(Ok(()))) {
        return Err(Error::CannotReceive);
    }

    Arrived {
        beneficiary: to,
        nonce: parsed.nonce,
        outcome: outcome.clone(),
        amount,
        fee,
        shares,
        source_domain: parsed.source_domain,
        adapter,
    }
    .publish(env);

    Ok(Receipt {
        outcome,
        amount,
        fee,
        shares,
    })
}

/// Pays the hook's fee and returns what was paid: nothing if there is none, if it is more than a
/// tenth of the amount, or if the transfer to the fee recipient fails.
fn pay_fee(
    env: &Env,
    usdc: &token::Client,
    config: &Config,
    action: Option<&Action>,
    amount: i128,
) -> i128 {
    let fee = action.map_or(0, |a| a.fee);
    if fee <= 0 || fee > amount / FEE_CAP_DIVISOR {
        return 0;
    }
    let this = env.current_contract_address();
    match usdc.try_transfer(&this, &config.fee_recipient, &fee) {
        Ok(Ok(())) => fee,
        _ => 0,
    }
}

/// Lets `adapter` pull exactly `amount` from this contract, once, and asks it to deposit it.
/// Deliberately not a `try`: a caught failure is one a submitter could cause (call depth) and so
/// choose the outcome. Any failure inside takes the whole transaction with it.
fn deposit(
    env: &Env,
    usdc: &Address,
    adapter: &Address,
    beneficiary: &Address,
    amount: i128,
    min_shares: i128,
) -> i128 {
    let this = env.current_contract_address();
    // Covers the next contract call only, so nothing may be called between these two.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: usdc.clone(),
                fn_name: symbol_short!("transfer"),
                args: (this.clone(), adapter.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
    AdapterClient::new(env, adapter).deposit(&this, beneficiary, &amount, &min_shares)
}

fn contract_id(env: &Env, address: &Address) -> BytesN<32> {
    match address.to_payload() {
        Some(AddressPayload::ContractIdHash(id)) => id,
        _ => panic_with_error!(env, Error::BadConfig),
    }
}
