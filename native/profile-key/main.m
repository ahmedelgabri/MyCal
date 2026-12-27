// Prints the key of the sign-ins that the Electron app stored, for the copy of its profile.
//
// macOS trusts this program with that key, so it must not hand it to just any program: only MyCal Next and
// MyCal Alpha, signed by the same team, get it.
#import <Foundation/Foundation.h>
#import <Security/Security.h>

static NSString *Team(void) {
  SecCodeRef code = NULL;
  SecStaticCodeRef file = NULL;
  CFDictionaryRef info = NULL;
  NSString *team = nil;
  if (SecCodeCopySelf(kSecCSDefaultFlags, &code) == errSecSuccess &&
      SecCodeCopyStaticCode(code, kSecCSDefaultFlags, &file) == errSecSuccess &&
      SecCodeCopySigningInformation(file, kSecCSSigningInformation, &info) == errSecSuccess)
    team = [(__bridge NSDictionary *)info objectForKey:(__bridge NSString *)kSecCodeInfoTeamIdentifier];
  if (info) CFRelease(info);
  if (file) CFRelease(file);
  if (code) CFRelease(code);
  return team;
}

static BOOL ParentIsMyCal(void) {
  NSString *team = Team();
  if (team == nil) return NO;
  NSString *rule = [NSString stringWithFormat:@"(identifier \"com.ahmedelgabri.mycal-next\" or identifier \"com.ahmedelgabri.mycal-alpha\") "
                                              @"and anchor apple generic "
                                              @"and certificate leaf[subject.OU] = \"%@\"", team];
  NSDictionary *process = @{ (__bridge NSString *)kSecGuestAttributePid: @(getppid()) };
  SecRequirementRef requirement = NULL;
  SecCodeRef parent = NULL;
  BOOL valid = SecRequirementCreateWithString((__bridge CFStringRef)rule, kSecCSDefaultFlags, &requirement) == errSecSuccess &&
      SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)process, kSecCSDefaultFlags, &parent) == errSecSuccess &&
      SecCodeCheckValidity(parent, kSecCSDefaultFlags, requirement) == errSecSuccess;
  if (parent) CFRelease(parent);
  if (requirement) CFRelease(requirement);
  return valid;
}

int main(void) {
  @autoreleasepool {
    if (!ParentIsMyCal()) return 1;
    // Without the right signature macOS would ask for a password. The app asks for a new sign-in instead.
    SecKeychainSetUserInteractionAllowed(false);
    CFTypeRef key = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)@{
      (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService: @"MyCal Safe Storage",
      (__bridge id)kSecAttrAccount: @"MyCal Key",
      (__bridge id)kSecReturnData: @YES,
    }, &key);
    if (status != errSecSuccess) {
      fprintf(stderr, "Keychain: %d\n", (int)status);
      return 2;
    }
    [NSFileHandle.fileHandleWithStandardOutput writeData:CFBridgingRelease(key)];
  }
  return 0;
}
