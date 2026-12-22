#import <CoreLocation/CoreLocation.h>
#import <MapKit/MapKit.h>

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
@property(nonatomic, copy) void (^done)(Place *);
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
  self.done(answer);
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

// Enough for a list under a field; Apple Maps can have many more.
static const NSUInteger MostPlaces = 6;

@interface MCPlaceSearch : NSObject <MKLocalSearchCompleterDelegate>
@property(nonatomic, strong) MKLocalSearchCompleter *completer;
@property(nonatomic, copy) void (^done)(NSArray<NSArray<NSString *> *> *);
- (void)cancel;
@end

static MCPlaceSearch *activeSearch = nil;

@implementation MCPlaceSearch

- (void)search:(NSString *)text {
  self.completer = [[MKLocalSearchCompleter alloc] init];
  self.completer.delegate = self;
  self.completer.resultTypes =
      MKLocalSearchCompleterResultTypeAddress | MKLocalSearchCompleterResultTypePointOfInterest;
  self.completer.queryFragment = text;
}

- (void)cancel {
  if (self.done != NULL) {
    self.done(@[]);
    self.done = NULL;
  }
  [self.completer cancel];
  self.completer.delegate = nil;
  if (activeSearch == self) activeSearch = nil;
  [running removeObject:self];
}

- (void)finish:(NSArray<MKLocalSearchCompletion *> *)results {
  if (self.done == NULL) return;
  NSMutableArray<NSArray<NSString *> *> *found = [NSMutableArray array];
  for (MKLocalSearchCompletion *result in results) {
    if (found.count >= MostPlaces) break;
    [found addObject:@[ result.title, result.subtitle ]];
  }
  self.done(found);
  self.done = NULL;
  [self.completer cancel];
  self.completer.delegate = nil;
  if (activeSearch == self) activeSearch = nil;
  [running removeObject:self];
}

// The completer can answer again as it learns more; the first answer is the one MyCal shows.
- (void)completerDidUpdateResults:(MKLocalSearchCompleter *)completer {
  [self finish:completer.results];
}

- (void)completer:(MKLocalSearchCompleter *)completer didFailWithError:(NSError *)error {
  [self finish:@[]];
}

@end

