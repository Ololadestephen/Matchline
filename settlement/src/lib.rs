#![no_std]
use soroban_sdk::{Address, BytesN, Env, contract, contractimpl, symbol_short, token};

#[contract]
pub struct Settlement;

#[contractimpl]
impl Settlement {
    // The platform checks all three bindings and the deployed code hash before issuing.
    pub fn __constructor(env: Env, owner: Address, asset: Address, workspace: BytesN<16>) {
        owner.require_auth();
        let store = env.storage().instance();
        store.set(&symbol_short!("owner"), &owner);
        store.set(&symbol_short!("asset"), &asset);
        store.set(&symbol_short!("workspace"), &workspace);
    }

    // No caller-supplied destination, admin, or upgrade path.
    pub fn settle(env: Env) -> i128 {
        let store = env.storage().instance();
        let owner: Address = store.get(&symbol_short!("owner")).unwrap();
        owner.require_auth();
        let asset: Address = store.get(&symbol_short!("asset")).unwrap();
        let token = token::Client::new(&env, &asset);
        let receiver = env.current_contract_address();
        let amount = token.balance(&receiver);
        if amount > 0 {
            token.transfer(&receiver, &owner, &amount);
        }
        amount
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{
        MuxedAddress,
        testutils::{Address as _, EnvTestConfig, MockAuth, MockAuthInvoke, MuxedAddress as _},
    };

    #[test]
    fn only_the_bound_owner_can_collect_their_own_receipts() {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        let asset = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let payer = Address::generate(&env);
        let register = |owner: &Address, tag| {
            env.register(
                Settlement,
                (owner, &asset, BytesN::from_array(&env, &[tag; 16])),
            )
        };
        let a = register(&alice, 1);
        let b = register(&bob, 2);
        token::StellarAssetClient::new(&env, &asset).mint(&payer, &80);
        let token = token::Client::new(&env, &asset);
        token.transfer(&payer, MuxedAddress::new(&a, u64::MAX), &50);
        token.transfer(&payer, MuxedAddress::new(&b, 42), &30);

        let client = SettlementClient::new(&env, &a);
        let invoke = MockAuthInvoke {
            contract: &a,
            fn_name: "settle",
            args: soroban_sdk::vec![&env],
            sub_invokes: &[],
        };
        assert!(
            client
                .mock_auths(&[MockAuth {
                    address: &bob,
                    invoke: &invoke
                }])
                .try_settle()
                .is_err()
        );
        assert_eq!(token.balance(&a), 50);
        let auth = [MockAuth {
            address: &alice,
            invoke: &invoke,
        }];
        assert_eq!(client.mock_auths(&auth).settle(), 50);
        assert_eq!(client.mock_auths(&auth).settle(), 0);
        assert_eq!(token.balance(&alice), 50);
        assert_eq!(token.balance(&b), 30);
        assert_eq!(token.balance(&bob), 0);
    }
}
