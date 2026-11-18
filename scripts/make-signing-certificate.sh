#!/usr/bin/env bash
# Makes the self-signed certificate that MyCal builds are signed with, once.
#
# Builds signed with this one certificate all have the same signature. It does NOT stop macOS asking
# for the Keychain password after every new build: that needs an Apple Developer ID, because macOS
# groups Keychain access by Apple Team ID. It also does not remove the "unverified developer" warning.
# See the README, "Build, sign and release".
#
# Usage: scripts/make-signing-certificate.sh --local | --github
#
#   1. Creates a key and a certificate named "MyCal Self-Signed", valid for 10 years.
#   2. Puts them in your login keychain, so `pnpm dist` on this Mac signs with them.
#   3. With --github, also stores them as secrets of the GitHub repository (through `gh`), so CI signs
#      releases with the same certificate. The key is not kept anywhere else, so this is the only
#      moment to do it; with --local, CI stays ad hoc signed.
#
# Anyone with the key can sign an app with MyCal's signature. Keep it in the keychain and the GitHub
# secrets only; this script deletes its own copies.
set -euo pipefail

case "${1:-}" in
  --local | --github) ;;
  *)
    echo "Usage: $0 --local | --github" >&2
    exit 2
    ;;
esac

name="MyCal Self-Signed"
keychain="${MYCAL_SIGN_KEYCHAIN:-$HOME/Library/Keychains/login.keychain-db}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if security find-certificate -c "$name" "$keychain" > /dev/null 2>&1; then
  echo "A certificate named \"$name\" is already in $keychain. Delete it in Keychain Access to make a new one." >&2
  exit 1
fi

cat > "$work/certificate.cnf" << CONFIG
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $name
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
CONFIG

# The openssl that ships with macOS writes a .p12 file that `security` can read.
password="$(uuidgen)"
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout "$work/key.pem" -out "$work/certificate.pem" -config "$work/certificate.cnf" 2> /dev/null
/usr/bin/openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/certificate.pem" \
  -name "$name" -out "$work/certificate.p12" -passout "pass:$password"

security import "$work/certificate.p12" -k "$keychain" -P "$password" -T /usr/bin/codesign
echo "Added \"$name\" to $keychain. \`pnpm dist\` now signs with it."

if [[ "$1" == "--github" ]]; then
  base64 < "$work/certificate.p12" | gh secret set MACOS_CERTIFICATE_P12
  printf '%s' "$password" | gh secret set MACOS_CERTIFICATE_PASSWORD
  echo "Stored the certificate in the repository's secrets. CI signs the next release with it."
fi
