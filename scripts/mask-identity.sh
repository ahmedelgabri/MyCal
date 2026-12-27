#!/usr/bin/env bash
# Hides the name in the Developer ID certificate from the log of GitHub Actions, which masks the P12 secret but
# not the identity that the tools print from it. It needs APPLE_CERTIFICATE and APPLE_CERTIFICATE_PASSWORD.
set -euo pipefail

subject="$(printf '%s' "$APPLE_CERTIFICATE" | base64 -d |
	/usr/bin/openssl pkcs12 -passin env:APPLE_CERTIFICATE_PASSWORD -clcerts -nokeys |
	/usr/bin/openssl x509 -noout -subject -nameopt sep_multiline,utf8)"
if [[ ! "$subject" =~ CN=Developer\ ID\ Application:\ (.+)\ \(([A-Z0-9]{10})\) ]]; then
	echo '::error::Cannot read the Developer ID signing identity.'
	exit 1
fi
printf '::add-mask::%s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
