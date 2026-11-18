// electron-builder runs this after it has signed the app ad hoc and before it builds the DMG.
//
// An ad hoc signature is different for every build, and macOS ties "Always Allow" for a Keychain item to
// the signature. So every new build asked for the Keychain password again. Signed with one certificate,
// every build is the same app to the Keychain: "identifier local.mycal and this certificate".
//
// The certificate is "MyCal Self-Signed", made by scripts/make-signing-certificate.sh. It is used when a
// keychain has it: the login keychain on a developer's Mac, or the one CI names in MYCAL_SIGN_KEYCHAIN.
// Without it the app stays ad hoc signed. See the README, "Signing".
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const IDENTITY = 'MyCal Self-Signed'

/** @param {string} keychain */
function hasIdentity(keychain) {
  const where = keychain === '' ? [] : [keychain]
  return execFileSync('security', ['find-identity', '-p', 'codesigning', ...where], { encoding: 'utf8' }).includes(
    `"${IDENTITY}"`,
  )
}

/** @param {{ appOutDir: string, packager: { appInfo: { productFilename: string } } }} context */
export default function signApp(context) {
  const keychain = process.env['MYCAL_SIGN_KEYCHAIN'] ?? ''
  if (!hasIdentity(keychain)) return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const from = keychain === '' ? [] : ['--keychain', keychain]
  execFileSync('codesign', ['--force', '--deep', '--sign', IDENTITY, ...from, app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
