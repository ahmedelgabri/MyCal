#include <CoreGraphics/CoreGraphics.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/time.h>
#include <unistd.h>

// WindowServer can report an on-screen window before its document starts loading.
static int visible(CFDictionaryRef window, pid_t pid) {
  pid_t owner;
  CGRect bounds;
  if (!CFNumberGetValue(CFDictionaryGetValue(window, kCGWindowOwnerPID), kCFNumberIntType, &owner)) return 0;
  if (!CGRectMakeWithDictionaryRepresentation(CFDictionaryGetValue(window, kCGWindowBounds), &bounds)) return 0;
  if (bounds.size.width < 480 || bounds.size.height < 500) return 0;
  return owner == pid;
}

int main(int argc, char **argv) {
  if (argc != 2) return 1;
  pid_t pid = atoi(argv[1]);
  for (int attempt = 0; attempt < 1000; attempt++) {
    CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
    if (!windows) return 1;
    for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
      if (visible(CFArrayGetValueAtIndex(windows, i), pid)) {
        struct timeval now;
        gettimeofday(&now, NULL);
        printf("%lld\n", (long long)now.tv_sec * 1000 + now.tv_usec / 1000);
        CFRelease(windows);
        return 0;
      }
    }
    CFRelease(windows);
    usleep(5000);
  }
  return 1;
}
