// Asks Core Location where this Mac is, from MyCal's own process. Location Services keeps its setting per
// app, and only for an app Launch Services knows: asked from the EventKit helper, a bare program, the
// switch in System Settings went back off at once. See docs/DECISIONS.md.
//
//   status(done)    calls done({ status }) once: "granted", "notDetermined" or "denied"; never asks.
//   read(done)      calls done({ status, latitude?, longitude? }) once; a place only when allowed, never asks.
//   locate(done)    the same, but asks the first time.

#define NAPI_VERSION 8
#import <CoreLocation/CoreLocation.h>
#include <node_api.h>

static NSString *StatusName(CLAuthorizationStatus status) {
  switch (status) {
  case kCLAuthorizationStatusNotDetermined:
    return @"notDetermined";
  case kCLAuthorizationStatusDenied:
  case kCLAuthorizationStatusRestricted:
    return @"denied";
  default:
    return @"granted";
  }
}

// One decimal is about 11 km: enough for sunrise to the minute, and the exact place goes no further.
static double Coarse(double degrees) { return round(degrees * 10) / 10; }

typedef struct {
  char status[16];
  bool found;
  double latitude;
  double longitude;
} Place;

static NSMutableSet *running;

typedef NS_ENUM(NSInteger, Mode) { ModeStatus, ModeRead, ModeAsk };

@interface MCPlaceFinder : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic) napi_threadsafe_function done;
@property(nonatomic) Mode mode;
@end

@implementation MCPlaceFinder

- (void)start {
  self.manager = [[CLLocationManager alloc] init];
  // The sky needs the region, not the street.
  self.manager.desiredAccuracy = kCLLocationAccuracyReduced;
  self.manager.delegate = self;
  if (self.mode == ModeAsk && self.manager.authorizationStatus == kCLAuthorizationStatusNotDetermined) {
    [self.manager requestWhenInUseAuthorization];
  }
}

- (void)locate {
  NSString *status = StatusName(self.manager.authorizationStatus);
  if ([status isEqualToString:@"granted"]) {
    [self.manager requestLocation];
  } else if ([status isEqualToString:@"denied"] || self.mode == ModeRead) {
    [self finish:nil];
  }
}

- (void)finish:(CLLocation *)place {
  if (self.done == NULL) return;
  Place *answer = calloc(1, sizeof(Place));
  strlcpy(answer->status, StatusName(self.manager.authorizationStatus).UTF8String, sizeof(answer->status));
  if (place != nil) {
    answer->found = true;
    answer->latitude = Coarse(place.coordinate.latitude);
    answer->longitude = Coarse(place.coordinate.longitude);
  }
  napi_call_threadsafe_function(self.done, answer, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(self.done, napi_tsfn_release);
  self.done = NULL;
  self.manager.delegate = nil;
  [running removeObject:self];
}

// Also called once the new manager knows the status. Read before that, the status can still be
// "notDetermined" for an app that was allowed.
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
  if (self.mode == ModeStatus) {
    [self finish:nil];
  } else {
    [self locate];
  }
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
  [self finish:locations.lastObject];
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
  [self finish:nil];
}

@end

static void CallDone(napi_env env, napi_value done, void *context, void *data) {
  Place *answer = data;
  if (env != NULL) {
    napi_value place, value, global;
    napi_create_object(env, &place);
    napi_create_string_utf8(env, answer->status, NAPI_AUTO_LENGTH, &value);
    napi_set_named_property(env, place, "status", value);
    if (answer->found) {
      napi_create_double(env, answer->latitude, &value);
      napi_set_named_property(env, place, "latitude", value);
      napi_create_double(env, answer->longitude, &value);
      napi_set_named_property(env, place, "longitude", value);
    }
    napi_get_global(env, &global);
    napi_call_function(env, global, done, 1, &place, NULL);
  }
  free(answer);
}

static napi_value Start(napi_env env, napi_callback_info info, Mode mode) {
  size_t count = 1;
  napi_value done, name;
  napi_get_cb_info(env, info, &count, &done, NULL, NULL);
  napi_create_string_utf8(env, "location", NAPI_AUTO_LENGTH, &name);
  MCPlaceFinder *finder = [[MCPlaceFinder alloc] init];
  napi_threadsafe_function call;
  napi_create_threadsafe_function(env, done, NULL, name, 0, 1, NULL, NULL, NULL, CallDone, &call);
  finder.done = call;
  finder.mode = mode;
  // The manager answers on this thread's run loop, which is Electron's main thread; the set keeps the finder alive until then.
  if (running == nil) running = [NSMutableSet set];
  [running addObject:finder];
  [finder start];
  return NULL;
}

static napi_value Status(napi_env env, napi_callback_info info) { return Start(env, info, ModeStatus); }

static napi_value Read(napi_env env, napi_callback_info info) { return Start(env, info, ModeRead); }

static napi_value Locate(napi_env env, napi_callback_info info) { return Start(env, info, ModeAsk); }

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "status", NAPI_AUTO_LENGTH, Status, NULL, &fn);
  napi_set_named_property(env, exports, "status", fn);
  napi_create_function(env, "read", NAPI_AUTO_LENGTH, Read, NULL, &fn);
  napi_set_named_property(env, exports, "read", fn);
  napi_create_function(env, "locate", NAPI_AUTO_LENGTH, Locate, NULL, &fn);
  napi_set_named_property(env, exports, "locate", fn);
  return exports;
}
