#import <Foundation/Foundation.h>

// The grids index civil days from 1970-01-01. Use noon in a fixed zone so a clock change, or a
// different zone on an event, never moves a label to a neighbouring day.
static NSString *MCSecondaryDates(NSString *kind, NSString *language, int first) {
  NSDictionary *identifiers = @{
    @"islamic-umalqura": NSCalendarIdentifierIslamicUmmAlQura,
    @"islamic-civil": NSCalendarIdentifierIslamicCivil,
    @"hebrew": NSCalendarIdentifierHebrew,
    @"persian": NSCalendarIdentifierPersian,
    @"chinese": NSCalendarIdentifierChinese,
  };
  if (!identifiers[kind] || first < -1000000 || first > 3000000) return @"[]";
  NSCalendar *calendar = [NSCalendar calendarWithIdentifier:identifiers[kind]];
  calendar.timeZone = [NSTimeZone timeZoneForSecondsFromGMT:0];
  NSLocale *locale = NSLocale.currentLocale;
  if ([kind hasPrefix:@"islamic-"]) {
    locale = [NSLocale localeWithLocaleIdentifier:[language isEqualToString:@"ar"] ? @"ar@numbers=arab" : @"en_GB"];
  }
  // DateFormatter derives the pattern (including era and Chinese cycle) from the locale's calendar.
  NSMutableDictionary *parts = [[NSLocale componentsFromLocaleIdentifier:locale.localeIdentifier] mutableCopy];
  parts[@"calendar"] = identifiers[kind];
  locale = [NSLocale localeWithLocaleIdentifier:[NSLocale localeIdentifierFromComponents:parts]];
  NSDateFormatter *(^format)(NSString *) = ^(NSString *pattern) {
    NSDateFormatter *formatter = [NSDateFormatter new];
    formatter.locale = locale;
    formatter.calendar = calendar;
    formatter.timeZone = calendar.timeZone;
    [formatter setLocalizedDateFormatFromTemplate:pattern];
    return formatter;
  };
  NSDateFormatter *number = format(@"d"), *monthDay = format(@"MMMMd"), *year = format(@"y");
  NSDateFormatter *month = format(@"MMMM"), *full = format(@"yMMMMd");
  NSMutableArray *dates = [NSMutableArray arrayWithCapacity:128];
  for (int i = 0; i < 128; i++) {
    NSDate *date = [NSDate dateWithTimeIntervalSince1970:(first + i + 0.5) * 86400];
    NSString *label = [monthDay stringFromDate:date];
    NSString *dayNumber = [number stringFromDate:date];
    [dates addObject:@{
      @"day": [calendar component:NSCalendarUnitDay fromDate:date] == 1 ? label : dayNumber,
      @"dayNumber": dayNumber,
      @"monthDay": label, @"year": [year stringFromDate:date],
      @"month": [month stringFromDate:date], @"full": [full stringFromDate:date],
    }];
  }
  NSData *json = [NSJSONSerialization dataWithJSONObject:dates options:0 error:nil];
  return [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
}
