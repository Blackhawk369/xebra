use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token, Address, Env, IntoVal,
};
use xebra_arrival_mock_vault::{MockVault, MockVaultClient};

use crate::{DefindexAdapter, DefindexAdapterClient, Error};

struct World {
    env: Env,
    adapter: DefindexAdapterClient<'static>,
    vault: MockVaultClient<'static>,
    usdc: token::Client<'static>,
    from: Address,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    let usdc = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let vault_id = env.register(MockVault, (usdc.clone(),));
    let adapter_id = env.register(DefindexAdapter, (vault_id.clone(), usdc.clone()));
    let from = Address::generate(&env);
    token::StellarAssetClient::new(&env, &usdc).mint(&from, &1000);
    env.set_auths(&[]);
    World {
        adapter: DefindexAdapterClient::new(&env, &adapter_id),
        vault: MockVaultClient::new(&env, &vault_id),
        usdc: token::Client::new(&env, &usdc),
        from,
        env,
    }
}

/// `from` signs exactly what the arrival contract authorises: one pull of `amount` into the
/// adapter. Nothing is signed for the adapter, so its own transfer into the vault has to be
/// authorised by the adapter or the call fails.
fn allow_pull(w: &World, amount: i128) {
    w.env.mock_auths(&[MockAuth {
        address: &w.from,
        invoke: &MockAuthInvoke {
            contract: &w.usdc.address,
            fn_name: "transfer",
            args: (w.from.clone(), w.adapter.address.clone(), amount).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
}

#[test]
fn the_beneficiary_gets_the_shares_and_the_adapter_keeps_nothing() {
    let w = world();
    let beneficiary = Address::generate(&w.env);
    allow_pull(&w, 600);
    assert_eq!(w.adapter.deposit(&w.from, &beneficiary, &600, &600), 600);
    assert_eq!(w.vault.balance(&beneficiary), 600);
    assert_eq!(w.usdc.balance(&w.from), 400);
    assert_eq!(w.usdc.balance(&w.adapter.address), 0);
    assert_eq!(w.vault.balance(&w.adapter.address), 0);
}

#[test]
fn too_few_shares_undoes_the_whole_deposit() {
    let w = world();
    let beneficiary = Address::generate(&w.env);
    allow_pull(&w, 600);
    assert_eq!(
        w.adapter.try_deposit(&w.from, &beneficiary, &600, &601),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::MinShares as u32
        )))
    );
    assert_eq!(w.usdc.balance(&w.from), 1000);
    assert_eq!(w.vault.total_supply(), 0);
}

#[test]
fn it_cannot_pull_from_someone_who_did_not_sign() {
    let w = world();
    let thief = Address::generate(&w.env);
    assert!(w.adapter.try_deposit(&w.from, &thief, &600, &0).is_err());
    assert_eq!(w.usdc.balance(&w.from), 1000);
}
