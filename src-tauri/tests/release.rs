use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};

fn decode(value: String) -> String {
    String::from_utf8(STANDARD.decode(value.trim()).unwrap()).unwrap()
}

// Run against the actual packaged bytes before any assets are published.
#[test]
#[ignore = "requires the staged release artifact"]
fn verify_update() {
    let artifact = format!("../{}", env::var("UPDATE_FILE").unwrap());
    let version = env::var("RELEASE_VERSION").unwrap();
    let key = PublicKey::decode(&decode(env::var("UPDATER_PUBLIC_KEY").unwrap())).unwrap();
    let signature = Signature::decode(&decode(
        fs::read_to_string(format!("{artifact}.sig")).unwrap(),
    ))
    .unwrap();
    key.verify(&fs::read(artifact).unwrap(), &signature, true)
        .unwrap();
    let expected = format!("version:{version}");
    assert!(signature
        .trusted_comment()
        .split('\t')
        .any(|part| part == expected));
}
