#![no_std]
use soroban_sdk::{Address, Env, contract, contractimpl};

// The SAC credits this address directly. No withdrawal or upgrade entry point.
#[contract]
pub struct Receiver;

#[contractimpl]
impl Receiver {
    pub fn receiver(env: Env) -> Address {
        env.current_contract_address()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{
        MuxedAddress,
        testutils::{Address as _, EnvTestConfig, MuxedAddress as _},
        token,
    };

    #[test]
    fn muxed_transfer_credits_the_shared_receiver() {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        let id = env.register(Receiver, ());
        assert_eq!(ReceiverClient::new(&env, &id).receiver(), id);
        let admin = Address::generate(&env);
        let payer = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(admin).address();
        env.mock_all_auths();
        token::StellarAssetClient::new(&env, &asset).mint(&payer, &50_000_000);
        let client = token::Client::new(&env, &asset);
        let to = MuxedAddress::new(&id, u64::MAX);
        client.transfer(&payer, &to, &50_000_000);
        assert_eq!(client.balance(&id), 50_000_000);
        assert_eq!(client.balance(&payer), 0);
    }
}
