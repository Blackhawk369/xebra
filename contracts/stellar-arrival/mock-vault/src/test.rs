use soroban_sdk::{testutils::Address as _, token, vec, Address, Env};

use crate::{MockVault, MockVaultClient};

fn setup() -> (
    Env,
    MockVaultClient<'static>,
    token::Client<'static>,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();
    let usdc = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let vault = MockVaultClient::new(&env, &env.register(MockVault, (usdc.clone(),)));
    let user = Address::generate(&env);
    token::StellarAssetClient::new(&env, &usdc).mint(&user, &1000);
    (env.clone(), vault, token::Client::new(&env, &usdc), user)
}

#[test]
fn a_deposit_mints_one_share_per_unit_and_shares_move_and_redeem() {
    let (env, vault, usdc, user) = setup();
    let (amounts, shares, _) = vault.deposit(&vec![&env, 600], &vec![&env, 600], &user, &true);
    assert_eq!((amounts, shares), (vec![&env, 600], 600));
    assert_eq!(usdc.balance(&vault.address), 600);
    assert_eq!(vault.total_supply(), 600);

    let other = Address::generate(&env);
    vault.transfer(&user, &other, &200);
    assert_eq!((vault.balance(&user), vault.balance(&other)), (400, 200));

    vault.withdraw(&200, &vec![&env, 200], &other);
    assert_eq!((vault.balance(&other), usdc.balance(&other)), (0, 200));
}

#[test]
fn shares_cannot_be_overdrawn() {
    let (env, vault, _, user) = setup();
    vault.deposit(&vec![&env, 100], &vec![&env, 100], &user, &true);
    let other = Address::generate(&env);
    assert!(vault.try_transfer(&user, &other, &101).is_err());
    assert!(vault.try_transfer(&user, &other, &-1).is_err());
    assert!(vault.try_withdraw(&101, &vec![&env, 0], &user).is_err());
}
