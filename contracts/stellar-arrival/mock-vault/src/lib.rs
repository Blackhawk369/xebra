//! TESTNET AND TESTS ONLY. A one-asset vault with the same `deposit` signature as a DeFindex vault,
//! needed because the testnet DeFindex and Blend deployments use their own USDC and not Circle's.
//! It invests nothing and earns nothing: one share per unit deposited, redeemable for the same.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, vec, Address,
    Env, MuxedAddress, String, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    InsufficientShares = 2,
    MinimumNotMet = 3,
}

#[contracttype]
pub enum Key {
    Asset,
    Supply,
    Shares(Address),
}

#[contract]
pub struct MockVault;

#[contractimpl]
impl MockVault {
    pub fn __constructor(env: Env, asset: Address) {
        env.storage().instance().set(&Key::Asset, &asset);
    }

    /// DeFindex's `deposit`: returns the amounts taken, the shares minted and the investments made
    /// (always none here).
    pub fn deposit(
        env: Env,
        amounts_desired: Vec<i128>,
        amounts_min: Vec<i128>,
        from: Address,
        _invest: bool,
    ) -> (Vec<i128>, i128, Option<u32>) {
        from.require_auth();
        let amount = amounts_desired.get(0).unwrap_or(0);
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if amount < amounts_min.get(0).unwrap_or(0) {
            panic_with_error!(&env, Error::MinimumNotMet);
        }
        token::Client::new(&env, &asset(&env)).transfer(
            &from,
            env.current_contract_address(),
            &amount,
        );
        set_shares(
            &env,
            &from,
            Self::balance(env.clone(), from.clone()) + amount,
        );
        set_supply(&env, Self::total_supply(env.clone()) + amount);
        (vec![&env, amount], amount, None)
    }

    pub fn withdraw(
        env: Env,
        withdraw_shares: i128,
        min_amounts_out: Vec<i128>,
        from: Address,
    ) -> Vec<i128> {
        from.require_auth();
        spend(&env, &from, withdraw_shares);
        if withdraw_shares < min_amounts_out.get(0).unwrap_or(0) {
            panic_with_error!(&env, Error::MinimumNotMet);
        }
        set_supply(&env, Self::total_supply(env.clone()) - withdraw_shares);
        token::Client::new(&env, &asset(&env)).transfer(
            &env.current_contract_address(),
            &from,
            &withdraw_shares,
        );
        vec![&env, withdraw_shares]
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Shares(id))
            .unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        spend(&env, &from, amount);
        let to = to.address();
        set_shares(&env, &to, Self::balance(env.clone(), to.clone()) + amount);
    }

    pub fn total_supply(env: Env) -> i128 {
        env.storage().instance().get(&Key::Supply).unwrap_or(0)
    }

    pub fn decimals(_env: Env) -> u32 {
        7
    }

    pub fn name(env: Env) -> String {
        String::from_str(&env, "Xebra testnet mock vault share")
    }

    pub fn symbol(env: Env) -> String {
        String::from_str(&env, "mockUSDC")
    }
}

fn asset(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&Key::Asset)
        .expect("set at deploy")
}

fn set_shares(env: &Env, id: &Address, amount: i128) {
    env.storage()
        .persistent()
        .set(&Key::Shares(id.clone()), &amount);
}

fn set_supply(env: &Env, amount: i128) {
    env.storage().instance().set(&Key::Supply, &amount);
}

fn spend(env: &Env, from: &Address, amount: i128) {
    let held = MockVault::balance(env.clone(), from.clone());
    if amount < 0 || amount > held {
        panic_with_error!(env, Error::InsufficientShares);
    }
    set_shares(env, from, held - amount);
}

#[cfg(test)]
mod test;
