#import <AppKit/AppKit.h>
#import <Security/Security.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>
#include <sqlite3.h>

static const char *busy(bool next) {
  return next ? "MyCal is already running. Choose MyCal → Quit MyCal Completely, then open MyCal Next."
              : "MyCal Next is already running. Choose MyCal Next → Quit MyCal Completely, then open MyCal.";
}

// A second profile must not start writing to the same calendar while the first
// still owns unsent or uncertain changes. Include committed WAL transactions.
static int pending(NSString *file) {
  struct stat st;
  if (lstat(file.fileSystemRepresentation, &st) != 0) return errno == ENOENT ? 0 : -1;
  if (!S_ISREG(st.st_mode)) return -1;
  sqlite3 *db = NULL;
  sqlite3_stmt *rows = NULL;
  int result = -1;
  if (sqlite3_open_v2(file.fileSystemRepresentation, &db, SQLITE_OPEN_READONLY, NULL) == SQLITE_OK &&
      sqlite3_prepare_v2(db, "SELECT 1 FROM pending_writes UNION ALL SELECT 1 FROM block_deletes "
                             "WHERE json_extract(data, '$.state') IS NOT 'confirmed' LIMIT 1", -1, &rows, NULL) == SQLITE_OK) {
    switch (sqlite3_step(rows)) {
      case SQLITE_DONE: result = 0; break;
      case SQLITE_ROW: result = 1; break;
    }
  }
  sqlite3_finalize(rows);
  sqlite3_close(db);
  return result;
}

static const char *compatible(NSString *root, bool next, bool installed) {
  NSString *other = next ? @"MyCal" : @"com.ahmedelgabri.mycal.tauri";
  if (installed) {
    NSString *identifier = next ? @"com.ahmedelgabri.mycal" : other;
    for (NSRunningApplication *app in [NSRunningApplication runningApplicationsWithBundleIdentifier:identifier]) {
      if (![[[NSBundle bundleWithURL:app.bundleURL] objectForInfoDictionaryKey:@"MyCalChannelGuard"] boolValue])
        return busy(next);
    }
  }
  if (next) {
    NSArray *apps = installed ? @[@"/Applications/MyCal.app", [NSHomeDirectory() stringByAppendingPathComponent:@"Applications/MyCal.app"]]
                              : @[[root stringByAppendingPathComponent:@"MyCal.app"]];
    for (NSString *path in apps) {
      if ([NSFileManager.defaultManager fileExistsAtPath:path] &&
          ![[NSBundle bundleWithPath:path] objectForInfoDictionaryKey:@"MyCalChannelGuard"])
        return "Update MyCal before opening MyCal Next. This version cannot prevent both apps from running.";
    }
  }
  NSString *db = [[root stringByAppendingPathComponent:other] stringByAppendingPathComponent:@"events.db"];
  switch (pending(db)) {
    case 0: return NULL;
    case 1: return next ? "Open MyCal and resolve unsent changes before switching to MyCal Next."
                        : "Open MyCal Next and resolve unsent changes before switching to MyCal.";
    default: return "Cannot verify pending calendar changes. Open the other app and check its profile before switching.";
  }
}

// Never unlink a locked file: two processes could then lock different inodes.
// Keep the descriptor open through shutdown. The kernel drops it even on a crash.
const char *calendar_guard(const char *directory, bool next, bool probe) {
  @autoreleasepool {
    NSString *root = directory ? [NSString stringWithUTF8String:directory] :
      [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support"];
    NSString *file = [root stringByAppendingPathComponent:@".mycal-service.lock"];
    const char *failure = "Cannot secure the MyCal service lock. Check Application Support permissions.";
    int fd = open(file.fileSystemRepresentation, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) return failure;
    struct stat st;
    if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_uid != getuid() || st.st_nlink != 1) {
      close(fd);
      return failure;
    }
    char channel = next ? 'N' : 'S';
    if (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      bool locked = errno == EWOULDBLOCK;
      char owner = 0;
      pread(fd, &owner, 1, 0);
      close(fd);
      if (!locked) return failure;
      if (probe && owner == channel) return NULL;
      return busy(next);
    }
    const char *problem = compatible(root, next, directory == NULL);
    if (!problem && !probe && pwrite(fd, &channel, 1, 0) != 1) problem = failure;
    if (problem || probe) close(fd);
    return problem;
  }
}

// The recipient of decrypted values must be our signed sibling, not merely
// something called MyCal Next.app. Never accept a path from the invoking process.
bool calendar_sibling(bool next) {
  @autoreleasepool {
    NSURL *bundle = [NSBundle.mainBundle.bundleURL.URLByDeletingLastPathComponent
        URLByAppendingPathComponent:next ? @"MyCal Next.app" : @"MyCal.app"];
    NSString *identifier = next ? @"com.ahmedelgabri.mycal.tauri" : @"com.ahmedelgabri.mycal";
    SecCodeRef selfCode = NULL;
    CFDictionaryRef info = NULL;
    if (SecCodeCopySelf(kSecCSDefaultFlags, &selfCode) != errSecSuccess) return false;
    OSStatus status = SecCodeCopySigningInformation(selfCode, kSecCSSigningInformation, &info);
    CFRelease(selfCode);
    if (status != errSecSuccess) return false;
    NSDictionary *signature = CFBridgingRelease(info);
    NSString *team = signature[(__bridge NSString *)kSecCodeInfoTeamIdentifier];
    if (!team.length) return false;
    NSString *rule = [NSString stringWithFormat:@"anchor apple generic and identifier \"%@\" and certificate leaf[subject.OU] = \"%@\"", identifier, team];
    SecRequirementRef requirement = NULL;
    SecStaticCodeRef code = NULL;
    if (SecRequirementCreateWithString((__bridge CFStringRef)rule, 0, &requirement) != errSecSuccess) return false;
    bool valid = SecStaticCodeCreateWithPath((__bridge CFURLRef)bundle, 0, &code) == errSecSuccess &&
        SecStaticCodeCheckValidity(code, kSecCSStrictValidate, requirement) == errSecSuccess &&
        [[[NSBundle bundleWithURL:bundle] objectForInfoDictionaryKey:@"MyCalChannelGuard"] boolValue];
    if (code) CFRelease(code);
    CFRelease(requirement);
    return valid;
  }
}

#ifdef CHANNEL_NODE
#include <node_api.h>

static napi_value check(napi_env env, napi_callback_info info) {
  size_t count = 3;
  napi_value args[3], answer;
  char directory[PATH_MAX];
  bool next = false, probe = false;
  size_t size = 0;
  if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 3 ||
      napi_get_value_string_utf8(env, args[0], directory, sizeof(directory), &size) != napi_ok ||
      size >= sizeof(directory) - 1 ||
      napi_get_value_bool(env, args[1], &next) != napi_ok || napi_get_value_bool(env, args[2], &probe) != napi_ok) {
    napi_throw_error(env, NULL, "Invalid calendar service lock request.");
    return NULL;
  }
  const char *reason = calendar_guard(size ? directory : NULL, next, probe);
  napi_create_string_utf8(env, reason ?: "", NAPI_AUTO_LENGTH, &answer);
  return answer;
}

static napi_value trusted(napi_env env, napi_callback_info info) {
  napi_value answer;
  napi_get_boolean(env, calendar_sibling(true), &answer);
  return answer;
}

static napi_value activate(napi_env env, napi_callback_info info) {
  size_t count = 2;
  napi_value args[2];
  char files[2][PATH_MAX];
  if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 2) goto failure;
  for (int i = 0; i < 2; i++) {
    size_t size;
    if (napi_get_value_string_utf8(env, args[i], files[i], PATH_MAX, &size) != napi_ok || size >= PATH_MAX - 1) goto failure;
  }
  if (renamex_np(files[0], files[1], RENAME_EXCL) == 0) return NULL;
failure:
  napi_throw_error(env, NULL, "Cannot activate the copied profile.");
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "check", NAPI_AUTO_LENGTH, check, NULL, &fn);
  napi_set_named_property(env, exports, "check", fn);
  napi_create_function(env, "trusted", NAPI_AUTO_LENGTH, trusted, NULL, &fn);
  napi_set_named_property(env, exports, "trusted", fn);
  napi_create_function(env, "activate", NAPI_AUTO_LENGTH, activate, NULL, &fn);
  napi_set_named_property(env, exports, "activate", fn);
  return exports;
}
#endif
