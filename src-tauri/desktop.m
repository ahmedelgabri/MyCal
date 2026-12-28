#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import <ServiceManagement/ServiceManagement.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UserNotifications/UserNotifications.h>
#import <WebKit/WebKit.h>
#import "../native/location/finders.h"
#import "../native/secondary-dates.h"

extern void calendar_event(const char *json);
extern const char *calendar_name(void);

// Called from agenda workers, with a locale-specific order, punctuation and day period.
char *calendar_time(int64_t atMs, bool day, bool use24Hour) {
  @autoreleasepool {
    NSDateFormatter *formatter = [NSDateFormatter new];
    formatter.locale = NSLocale.currentLocale;
    [formatter setLocalizedDateFormatFromTemplate:day ? @"EEEE MMMM d" : use24Hour ? @"HHmm" : @"hmm"];
    NSDate *date = [NSDate dateWithTimeIntervalSince1970:atMs / 1000.0];
    const char *label = [formatter stringFromDate:date].UTF8String;
    return label ? strdup(label) : NULL;
  }
}

// The items of the Edit and View menus that Rune does not have. They go to the view with the focus, after
// the click that chose them is over.
void calendar_edit(const char *raw, const char *selection) {
  static NSSpeechSynthesizer *voice;
  NSString *what = @(raw);
  NSString *selected = @(selection);
  dispatch_async(dispatch_get_main_queue(), ^{
    NSView<NSTextInputClient> *view = (id)NSApp.keyWindow.firstResponder;
    // Only a field that is typed in has a context for its text.
    BOOL typing = [view conformsToProtocol:@protocol(NSTextInputClient)] && view.inputContext;
    if ([what isEqual:@"paste"]) {
      [NSApp sendAction:@selector(paste:) to:nil from:nil];
    } else if ([what isEqual:@"full screen"]) {
      [NSApp sendAction:@selector(toggleFullScreen:) to:nil from:nil];
    } else if ([what isEqual:@"substitutions"]) {
      [NSSpellChecker.sharedSpellChecker.substitutionsPanel orderFront:nil];
    } else if ([what isEqual:@"delete"] && typing) {
      for (NSNumber *type in @[ @(NSEventTypeKeyDown), @(NSEventTypeKeyUp) ]) {
        [NSApp.keyWindow sendEvent:[NSEvent keyEventWithType:type.unsignedIntegerValue location:NSZeroPoint
            modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:NSApp.keyWindow.windowNumber
            context:nil characters:@"\x7f" charactersIgnoringModifiers:@"\x7f" isARepeat:NO keyCode:51]];
      }
    } else if ([what isEqual:@"speak"]) {
      NSString *text = typing ? [view attributedSubstringForProposedRange:view.selectedRange actualRange:NULL].string : nil;
      if (!text.length) text = selected;
      if (!voice) voice = [NSSpeechSynthesizer new];
      if (text.length) [voice startSpeakingString:text];
    } else if ([what isEqual:@"hush"]) {
      [voice stopSpeaking];
    }
  });
}

// What macOS changes in text that is typed: 1 for quotes, 2 for dashes, 4 for the user's replacements.
// `flipped` has those to switch first. A switch is kept under Chromium's name for it. Until there is one,
// that of MyCal counts, and then that of the Mac.
int calendar_substitutions(int flipped) {
  NSArray *names = @[ @"QuoteSubstitution", @"DashSubstitution", @"TextReplacement" ];
  BOOL ofTheMac[] = { NSSpellChecker.automaticQuoteSubstitutionEnabled,
    NSSpellChecker.automaticDashSubstitutionEnabled, NSSpellChecker.automaticTextReplacementEnabled };
  int on = 0;
  for (int at = 0; at < 3; at++) {
    NSString *key = [NSString stringWithFormat:@"WebAutomatic%@Enabled", names[at]];
    id kept = [NSUserDefaults.standardUserDefaults objectForKey:key]
        ?: CFBridgingRelease(CFPreferencesCopyAppValue((CFStringRef)key, CFSTR("com.ahmedelgabri.mycal")));
    BOOL now = [kept isKindOfClass:NSNumber.class] ? [kept boolValue] : ofTheMac[at];
    if (flipped & 1 << at) {
      now = !now;
      [NSUserDefaults.standardUserDefaults setBool:now forKey:key];
    }
    if (now) on |= 1 << at;
  }
  return on;
}

// The language that Chromium takes for the app: the first language of the user, or the nearest that the
// app has. `languages` are separated by commas.
char *calendar_language(const char *languages) {
  @autoreleasepool {
    NSArray *all = [@(languages) componentsSeparatedByString:@","];
    return strdup([NSBundle preferredLocalizationsFromArray:all].firstObject.UTF8String ?: "en-US");
  }
}

// The day that weeks start with in the region of this Mac, where 0 is Sunday.
int calendar_first_weekday(void) {
  NSCalendar *calendar = [NSCalendar calendarWithIdentifier:NSCalendarIdentifierGregorian];
  calendar.locale = NSLocale.currentLocale;
  return (int)calendar.firstWeekday - 1;
}

char *calendar_secondary_dates(const char *kind, const char *language, int first) {
  @autoreleasepool {
    return strdup(MCSecondaryDates(@(kind), @(language), first).UTF8String);
  }
}

// Seconds since 1970 in the words of a language, with the parts of an ICU template. An end that is not a
// number leaves one date. The parts that a range shares are said once. Every space is a plain one, as in
// the texts of Chromium.
char *calendar_words(const char *language, const char *template, const char *zone, double start, double end) {
  @autoreleasepool {
    // Making a formatter is slow, and the calendar writes times on every redraw.
    NSMutableDictionary *kept = NSThread.currentThread.threadDictionary;
    NSString *key = [NSString stringWithFormat:@"words %s %s %s %d", language, template, zone, isnan(end)];
    id formatter = kept[key];
    if (!formatter) {
      NSLocale *locale = [NSLocale localeWithLocaleIdentifier:@(language)];
      if (isnan(end)) {
        NSDateFormatter *one = [NSDateFormatter new];
        one.locale = locale;
        [one setLocalizedDateFormatFromTemplate:@(template)];
        formatter = one;
      } else {
        NSDateIntervalFormatter *range = [NSDateIntervalFormatter new];
        range.locale = locale;
        range.calendar = [locale objectForKey:NSLocaleCalendar];
        range.dateTemplate = @(template);
        formatter = range;
      }
      [formatter setTimeZone:[NSTimeZone timeZoneWithName:@(zone)]];
      kept[key] = formatter;
    }
    NSDate *from = [NSDate dateWithTimeIntervalSince1970:start];
    NSString *words = isnan(end) ? [formatter stringFromDate:from]
                                 : [formatter stringFromDate:from toDate:[NSDate dateWithTimeIntervalSince1970:end]];
    for (NSString *space in @[ @"\u202f", @"\u2009", @"\u00a0" ]) {
      words = [words stringByReplacingOccurrencesOfString:space withString:@" "];
    }
    return words ? strdup(words.UTF8String) : NULL;
  }
}

// "A, B, and C" in a language. `items` are separated by line ends.
char *calendar_list(const char *language, const char *items) {
  @autoreleasepool {
    NSListFormatter *formatter = [NSListFormatter new];
    formatter.locale = [NSLocale localeWithLocaleIdentifier:@(language)];
    NSString *list = [formatter stringFromItems:[@(items) componentsSeparatedByString:@"\n"]];
    return list ? strdup(list.UTF8String) : NULL;
  }
}

void calendar_system_version(long *major, long *minor, long *patch) {
  @autoreleasepool {
    NSOperatingSystemVersion version = NSProcessInfo.processInfo.operatingSystemVersion;
    *major = version.majorVersion;
    *minor = version.minorVersion;
    *patch = version.patchVersion;
  }
}

// WebKit writes its date and time fields in the app's language and ignores the region chosen in System
// Settings; Chromium follows the region. So for this process only, the language gets that region. Answers
// the language as it was, for the page's own texts. Call it before anything of WebKit starts.
char *calendar_use_region(void) {
  @autoreleasepool {
    NSString *language = NSLocale.preferredLanguages.firstObject ?: @"en-US";
    NSString *region = NSLocale.currentLocale.countryCode;
    if (region) {
      NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
      NSMutableDictionary *arguments = [[defaults volatileDomainForName:NSArgumentDomain] mutableCopy];
      NSString *code = [NSLocale localeWithLocaleIdentifier:language].languageCode;
      arguments[@"AppleLanguages"] = @[ [NSString stringWithFormat:@"%@-%@", code, region] ];
      [defaults removeVolatileDomainForName:NSArgumentDomain];
      [defaults setVolatileDomain:arguments forName:NSArgumentDomain];
    }
    return strdup(language.UTF8String);
  }
}

@interface NSObject (WebKitFeatures)
+ (NSArray *)_features;
- (NSString *)key;
- (void)_setEnabled:(BOOL)enabled forFeature:(id)feature;
@end

// WebKit holds a page near 60 frames a second, also on a 120 Hz screen, where Chromium does not. Only this
// private switch lifts that. Without it, panning is less smooth and nothing else changes.
void calendar_full_frame_rate(void *webview) {
  WKPreferences *preferences = ((__bridge WKWebView *)webview).configuration.preferences;
  if (![WKPreferences respondsToSelector:@selector(_features)] ||
      ![preferences respondsToSelector:@selector(_setEnabled:forFeature:)]) return;
  for (id feature in [(id)WKPreferences.class _features])
    if ([[feature key] isEqual:@"PreferPageRenderingUpdatesNear60FPSEnabled"])
      [(id)preferences _setEnabled:NO forFeature:feature];
}

#ifdef MYCAL_DEBUG
// Send the key to this app's menu only, never to the user's active application.
bool calendar_shortcut(const char *key) {
  NSString *text = [NSString stringWithUTF8String:key];
  NSEvent *event = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
      modifierFlags:NSEventModifierFlagCommand timestamp:NSProcessInfo.processInfo.systemUptime
      windowNumber:0 context:nil characters:text charactersIgnoringModifiers:text isARepeat:NO keyCode:0];
  return [NSApp.mainMenu performKeyEquivalent:event];
}
#endif

static void Send(NSDictionary *message) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
  if (data) calendar_event([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding].UTF8String);
}

static void Reply(NSNumber *token, id value) {
  Send(@{ @"event": @"reply", @"id": token, @"value": value ?: NSNull.null });
}

static NSStatusItem *tray;
static NSDictionary *view;
static NSString *update;
static BOOL terminating;

// AppKit expects one answer, on the main thread, after the write drain.
bool calendar_finish_termination(void) {
  if (!terminating) return false;
  terminating = NO;
  [NSApp replyToApplicationShouldTerminate:YES];
  return true;
}

static void Item(NSMenu *menu, NSString *label, NSDictionary *message);

@interface MyCalDesktop : NSObject <UNUserNotificationCenterDelegate, NSApplicationDelegate>
@end

@implementation MyCalDesktop
- (NSMenu *)applicationDockMenu:(NSApplication *)app {
  NSMenu *menu = [[NSMenu alloc] init];
  Item(menu, @"Quit MyCal Completely", @{ @"event": @"quit" });
  return menu;
}

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)app {
  if (!terminating) {
    terminating = YES;
    dispatch_async(dispatch_get_main_queue(), ^{ Send(@{ @"event": @"quit" }); });
  }
  return NSTerminateLater;
}

- (void)selected:(NSMenuItem *)item {
  Send(item.representedObject);
}

- (void)zoomInAlias:(NSMenuItem *)item {
  NSInteger index = [item.menu indexOfItemWithTitle:@"Zoom In"];
  if (index >= 0 && index < item.menu.numberOfItems) [item.menu performActionForItemAtIndex:index];
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
      willPresentNotification:(UNNotification *)notification
        withCompletionHandler:(void (^)(UNNotificationPresentationOptions))done {
  done(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
      didReceiveNotificationResponse:(UNNotificationResponse *)response
        withCompletionHandler:(void (^)(void))done {
  NSString *action = response.actionIdentifier;
  NSString *choice = [action isEqualToString:UNNotificationDefaultActionIdentifier] ? @"click" :
      [action isEqualToString:@"action"] ? @"action" : @"dismiss";
  Send(@{ @"event": @"notice", @"id": @(response.notification.request.identifier.longLongValue), @"value": choice });
  done();
}
@end

static MyCalDesktop *desktop;

static void Item(NSMenu *menu, NSString *label, NSDictionary *message) {
  NSMenuItem *item = [menu addItemWithTitle:label action:@selector(selected:) keyEquivalent:@""];
  item.target = desktop;
  item.representedObject = message;
}

// Keep Tauri's delegate and all its existing methods. AppKit only asks the
// application delegate for these two actions, which Tauri doesn't implement.
static BOOL AddDelegateAction(SEL selector) {
  Method method = class_getInstanceMethod(MyCalDesktop.class, selector);
  return class_addMethod(object_getClass(NSApp.delegate), selector, method_getImplementation(method),
                         method_getTypeEncoding(method));
}

// Tauri exposes a single accelerator per action. AppKit accepts hidden alternatives.
void calendar_menu_roles(bool zoomAlias) {
  NSMenu *view = [NSApp.mainMenu itemWithTitle:@"View"].submenu;
  NSMenuItem *zoom = [view itemWithTitle:@"Zoom In"];
  if (zoomAlias && zoom) {
    NSMenuItem *equal = [view addItemWithTitle:@"Zoom In (Alternate)" action:@selector(zoomInAlias:) keyEquivalent:@"="];
    equal.target = desktop;
    equal.keyEquivalentModifierMask = NSEventModifierFlagCommand;
    equal.hidden = YES;
    equal.allowsKeyEquivalentWhenHidden = YES;
  }
  // Standard responder-chain actions not exposed by Tauri's predefined items.
  NSMenu *edit = [NSApp.mainMenu itemWithTitle:@"Edit"].submenu;
  NSInteger index = [edit indexOfItemWithTitle:@"Select All"];
  if (edit && index >= 0 && index < edit.numberOfItems) {
    NSMenuItem *paste = [edit insertItemWithTitle:@"Paste and Match Style" action:@selector(pasteAsPlainText:)
        keyEquivalent:@"v" atIndex:index++];
    paste.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption | NSEventModifierFlagShift;
    [edit insertItemWithTitle:@"Delete" action:@selector(delete:) keyEquivalent:@"" atIndex:index];
    [edit addItem:NSMenuItem.separatorItem];
    NSMenu *speech = [[NSMenu alloc] initWithTitle:@"Speech"];
    [speech addItemWithTitle:@"Start Speaking" action:@selector(startSpeaking:) keyEquivalent:@""];
    [speech addItemWithTitle:@"Stop Speaking" action:@selector(stopSpeaking:) keyEquivalent:@""];
    [edit addItemWithTitle:@"Speech" action:NULL keyEquivalent:@""].submenu = speech;
  }
  NSMenu *window = [NSApp.mainMenu itemWithTitle:@"Window"].submenu;
  if (window) {
    [window addItem:NSMenuItem.separatorItem];
    [window addItemWithTitle:@"Bring All to Front" action:@selector(arrangeInFront:) keyEquivalent:@""];
    NSApp.windowsMenu = window;
  }
  NSMenu *help = [NSApp.mainMenu itemWithTitle:@"Help"].submenu;
  if (help) NSApp.helpMenu = help;
}

static NSMenu *TrayMenu(void) {
  NSMenu *menu = [[NSMenu alloc] init];
  for (NSDictionary *day in view[@"days"]) {
    if (day[@"heading"]) [menu addItem:[NSMenuItem sectionHeaderWithTitle:day[@"heading"]]];
    for (NSDictionary *item in day[@"items"]) {
      Item(menu, item[@"label"], @{ @"event": @"selected", @"value": item[@"event"] });
    }
  }
  if (menu.numberOfItems) [menu addItem:NSMenuItem.separatorItem];
  Item(menu, [@"Open " stringByAppendingString:@(calendar_name())], @{ @"event": @"show" });
  if (update) Item(menu, [NSString stringWithFormat:@"Restart to Update (%@)", update], @{ @"event": @"restart" });
  [menu addItem:NSMenuItem.separatorItem];
  Item(menu, @"Quit MyCal Completely", @{ @"event": @"quit" });
  return menu;
}

static void DrawTray(void) {
  NSString *title = view[@"title"] ?: @"";
  if (![tray.button.title isEqual:title]) tray.button.title = title;
  static NSArray *days;
  static NSString *version;
  if (!tray.menu || ![days isEqual:view[@"days"]] || version != update) {
    days = view[@"days"];
    version = update;
    tray.menu = TrayMenu();
  }
}

bool calendar_menus(bool testing) {
  desktop = [MyCalDesktop new];
  BOOL dock = AddDelegateAction(@selector(applicationDockMenu:));
  BOOL quit = AddDelegateAction(@selector(applicationShouldTerminate:));
  if (!testing) return dock && quit;
  NSMenu *menu = [NSApp.delegate applicationDockMenu:NSApp];
  NSMenu *trayMenu = TrayMenu();
  NSDictionary *event = @{ @"id": @"test" };
  view = @{ @"days": @[ @{ @"heading": @"Today", @"items": @[ @{ @"label": @"Meeting", @"event": event } ] } ] };
  update = @"test";
  NSMenu *withEvent = TrayMenu();
  view = nil;
  update = nil;
  return dock && quit && [[withEvent itemWithTitle:@"Meeting"].representedObject[@"value"] isEqual:event]
      && [[withEvent itemWithTitle:@"Restart to Update (test)"].representedObject[@"event"] isEqual:@"restart"]
      && [menu.itemArray.firstObject.representedObject[@"event"] isEqual:@"quit"]
      && [trayMenu.itemArray.firstObject.representedObject[@"event"] isEqual:@"show"]
      && [trayMenu.itemArray.lastObject.representedObject[@"event"] isEqual:@"quit"];
}

static void Notify(NSDictionary *value, NSNumber *token) {
  UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
  [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                       completionHandler:^(BOOL granted, NSError *error) {
    if (error || !granted) {
      Send(@{ @"event": @"notice", @"id": token, @"value": @"dismiss" });
      return;
    }
    UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
    content.title = value[@"title"];
    content.body = value[@"body"];
    content.sound = UNNotificationSound.defaultSound;
    NSString *title = value[@"action"];
    content.categoryIdentifier = title ?: @"reminder";
    NSArray *actions = title ? @[[UNNotificationAction actionWithIdentifier:@"action" title:title options:0]] : @[];
    UNNotificationCategory *category = [UNNotificationCategory categoryWithIdentifier:content.categoryIdentifier
        actions:actions intentIdentifiers:@[] options:UNNotificationCategoryOptionCustomDismissAction];
    // MyCal owns these categories. Serial registration keeps simultaneous alerts from
    // overwriting each other's actions when both read the previous set.
    dispatch_async(dispatch_get_main_queue(), ^{
      static NSMutableSet *categories;
      if (!categories) categories = [NSMutableSet set];
      [categories addObject:category];
      [center setNotificationCategories:[categories copy]];
      [center addNotificationRequest:[UNNotificationRequest requestWithIdentifier:token.stringValue content:content trigger:nil]
          withCompletionHandler:^(NSError *failure) {
            if (failure) Send(@{ @"event": @"notice", @"id": token, @"value": @"dismiss" });
          }];
    });
  }];
}

bool calendar_login(void) {
  return SMAppService.mainAppService.status == SMAppServiceStatusEnabled;
}

bool calendar_at_login(void) {
  NSAppleEventDescriptor *event = NSAppleEventManager.sharedAppleEventManager.currentAppleEvent;
  return [event paramDescriptorForKeyword:keyAEPropData].enumCodeValue == keyAELaunchedAsLogInItem;
}

extern const unsigned char *calendar_badge(size_t *length);

// The window draws the icon of the theme without knowing which app it is in, so the badge goes on here.
static NSImage *Badged(NSImage *image) {
  size_t size;
  const unsigned char *svg = calendar_badge(&size);
  NSImage *badge = [[NSImage alloc] initWithData:[NSData dataWithBytes:svg length:size]];
  return [NSImage imageWithSize:image.size flipped:NO drawingHandler:^BOOL(NSRect all) {
    [image drawInRect:all];
    // The tile takes 824 of 1024 parts of the picture (drawDockIcon in src/renderer/app-icon.ts).
    CGFloat room = all.size.width * 100 / 1024;
    [badge drawInRect:NSInsetRect(all, room, room)];
    return YES;
  }];
}

static void ShowDockIcon(NSData *png) {
  NSImage *image = [[NSImage alloc] initWithData:png];
  if (![image isValid]) return;
  NSString *style = [NSUserDefaults.standardUserDefaults stringForKey:@"AppleIconAppearanceTheme"];
  BOOL layered = NSBundle.mainBundle.bundleIdentifier && ([style hasPrefix:@"Clear"] || [style hasPrefix:@"Tinted"]);
  NSApp.applicationIconImage = layered ? nil : Badged(image);
}

extern const unsigned char *calendar_dock_icon(bool dark, size_t *length);
extern const unsigned char *calendar_tray_icon(size_t *length);

void calendar_start(const unsigned char *icon, size_t length) {
  NSString *appearance = [NSApp.effectiveAppearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]];
  size_t size;
  const unsigned char *dock = calendar_dock_icon([appearance isEqual:NSAppearanceNameDarkAqua], &size);
  ShowDockIcon([NSData dataWithBytes:dock length:size]);
  if (NSBundle.mainBundle.bundleIdentifier) UNUserNotificationCenter.currentNotificationCenter.delegate = desktop;
  running = [NSMutableSet set];
  tray = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
  NSImage *image = [[NSImage alloc] initWithData:[NSData dataWithBytes:icon length:length]];
  const unsigned char *small = calendar_tray_icon(&size);
  NSImageRep *rep = [NSBitmapImageRep imageRepWithData:[NSData dataWithBytes:small length:size]];
  if (rep) [image addRepresentation:rep];
  image.template = YES;
  image.size = NSMakeSize(18, 18);
  tray.button.image = image;
  tray.button.imagePosition = NSImageLeft;
  tray.button.toolTip = @(calendar_name());
  tray.button.font = [NSFont monospacedDigitSystemFontOfSize:NSFont.systemFontSize weight:NSFontWeightRegular];
  DrawTray();
  [NSWorkspace.sharedWorkspace.notificationCenter addObserverForName:NSWorkspaceDidWakeNotification object:nil
      queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification * __unused note) { Send(@{ @"event": @"resume" }); }];
  [NSNotificationCenter.defaultCenter addObserverForName:NSSystemTimeZoneDidChangeNotification object:nil
      queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification * __unused note) { Send(@{ @"event": @"zone" }); }];
}

void calendar_native(const char *json) {
  NSDictionary *message = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:json length:strlen(json)] options:0 error:nil];
  NSString *op = message[@"op"];
  NSNumber *token = message[@"id"];
  id value = message[@"value"];
  if ([op isEqualToString:@"tray"]) {
    view = value;
    DrawTray();
  } else if ([op isEqualToString:@"update"]) {
    update = value;
    DrawTray();
  } else if ([op isEqualToString:@"dock"]) {
    NSString *prefix = @"data:image/png;base64,";
    if (![value hasPrefix:prefix]) return;
    NSData *png = [[NSData alloc] initWithBase64EncodedString:[value substringFromIndex:prefix.length] options:0];
    if (png) ShowDockIcon(png);
  } else if ([op isEqualToString:@"login"]) {
    SMAppService *service = SMAppService.mainAppService;
    if ([value boolValue] != calendar_login()) {
      if ([value boolValue]) [service registerAndReturnError:nil];
      else [service unregisterAndReturnError:nil];
    }
    Send(@{ @"event": @"login", @"value": @(calendar_login()) });
  } else if ([op isEqualToString:@"copy"]) {
    [NSPasteboard.generalPasteboard clearContents];
    if ([NSPasteboard.generalPasteboard setString:value forType:NSPasteboardTypeString]) Reply(token, nil);
    else Send(@{ @"event": @"reply", @"id": token, @"error": @"MyCal could not copy the text." });
  } else if ([op isEqualToString:@"choose"]) {
    NSOpenPanel *panel = NSOpenPanel.openPanel;
    panel.allowedContentTypes = @[[UTType typeWithFilenameExtension:@"ics"]];
    [panel beginWithCompletionHandler:^(NSModalResponse result) { Reply(token, result == NSModalResponseOK ? panel.URL.path : nil); }];
  } else if ([op isEqualToString:@"notification"]) {
    if (NSBundle.mainBundle.bundleIdentifier) Notify(value, token);
    else Send(@{ @"event": @"notice", @"id": token, @"value": @"dismiss" });
  } else if ([op isEqualToString:@"locate"]) {
    MCPlaceFinder *finder = [MCPlaceFinder new];
    finder.mode = [value boolValue] ? ModeAsk : ModeRead;
    finder.done = ^(Place *place) {
      NSMutableDictionary *answer = [@{ @"access": @(place->status) } mutableCopy];
      if (place->found) {
        answer[@"latitude"] = @(place->latitude);
        answer[@"longitude"] = @(place->longitude);
      }
      free(place);
      Reply(token, answer);
    };
    [running addObject:finder];
    [finder start];
    // Rust times out after 30 seconds even if Location Services never answers.
    __weak MCPlaceFinder *pending = finder;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 31 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      [pending finish:nil];
    });
  } else if ([op isEqualToString:@"places"]) {
    [activeSearch cancel];
    MCPlaceSearch *search = [MCPlaceSearch new];
    search.done = ^(NSArray *results) {
      NSMutableArray *places = [NSMutableArray array];
      for (NSArray *pair in results) [places addObject:@{ @"title": pair[0], @"subtitle": pair[1] }];
      Reply(token, places);
    };
    activeSearch = search;
    [running addObject:search];
    [search search:value];
    __weak MCPlaceSearch *pending = search;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 31 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      [pending cancel];
    });
  }
}

void calendar_refuse(const char *message) {
  [NSApplication sharedApplication];
  NSAlert *alert = [NSAlert new];
  alert.messageText = [@"Cannot open " stringByAppendingString:@(calendar_name())];
  alert.informativeText = [NSString stringWithUTF8String:message];
  [alert runModal];
}
