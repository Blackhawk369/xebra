//! Deposits into one DeFindex vault for someone else and hands them the vault shares, in one call.
//!
//! The arrival contract names no vault of its own. A burn's hook names an adapter, the arrival
//! contract authorises that adapter to pull exactly the arriving amount, and calls `deposit`. If
//! anything here fails, the whole call is rolled back and the arrival contract delivers plain USDC.
//!
//! No admin, no upgrade, no storage beyond the two addresses set at deploy. It holds nothing
//! between transactions. The vault is run by someone else and may be upgradable.
#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, token,
    vec, Address, Env, IntoVal, Symbol, Val, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The vault would give fewer shares than the signed `min_shares`.
    MinShares = 1,
    /// The vault took the USDC and gave no shares.
    NoShares = 2,
}

/// The part of a DeFindex vault this uses. The vault is also the token of its own shares.
/// The third returned value (the investments made) is not read.
#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn deposit(
        env: Env,
        amounts_desired: Vec<i128>,
        amounts_min: Vec<i128>,
        from: Address,
        invest: bool,
    ) -> (Vec<i128>, i128, Val);
}

#[contracttype]
pub enum Key {
    Vault,
    Usdc,
}

#[contract]
pub struct DefindexAdapter;

#[contractimpl]
impl DefindexAdapter {
    pub fn __constructor(env: Env, vault: Address, usdc: Address) {
        env.storage().instance().set(&Key::Vault, &vault);
        env.storage().instance().set(&Key::Usdc, &usdc);
    }

    /// Pulls `amount` USDC from `from`, deposits it, sends the shares to `beneficiary` and returns
    /// how many. Fails, changing nothing, if that is fewer than `min_shares`.
    pub fn deposit(
        env: Env,
        from: Address,
        beneficiary: Address,
        amount: i128,
        min_shares: i128,
    ) -> i128 {
        let (vault, usdc) = Self::config(env.clone());
        let this = env.current_contract_address();

        token::Client::new(&env, &usdc).transfer(&from, &this, &amount);

        // Counted from the balance, not from the returned figure: a first deposit locks some
        // shares in the vault.
        let shares_token = token::Client::new(&env, &vault);
        let before = shares_token.balance(&this);

        // The vault pulls the USDC with its own nested `transfer`, which needs this signature. It
        // covers the very next contract call only, so nothing may be called in between.
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: usdc,
                    fn_name: Symbol::new(&env, "transfer"),
                    args: (this.clone(), vault.clone(), amount).into_val(&env),
                },
                sub_invocations: vec![&env],
            }),
        ]);

        VaultClient::new(&env, &vault).deposit(
            &vec![&env, amount],
            // All of it or nothing: USDC the vault did not take would stay in this contract.
            &vec![&env, amount],
            &this,
            &true,
        );
        let shares = shares_token.balance(&this) - before;

        if shares <= 0 {
            panic_with_error!(&env, Error::NoShares);
        }
        if shares < min_shares {
            panic_with_error!(&env, Error::MinShares);
        }
        shares_token.transfer(&this, &beneficiary, &shares);
        shares
    }

    pub fn config(env: Env) -> (Address, Address) {
        let get = |key| env.storage().instance().get(&key).expect("set at deploy");
        (get(Key::Vault), get(Key::Usdc))
    }
}

#[cfg(test)]
mod test;
