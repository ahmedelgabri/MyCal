#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import <ServiceManagement/ServiceManagement.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UserNotifications/UserNotifications.h>
#import "../native/location/finders.h"

extern void calendar_event(const char *json);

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
  // The host exits after flushing pending edits and installing any staged update.
  Send(@{ @"event": @"quit" });
  return NSTerminateCancel;
}

- (void)selected:(NSMenuItem *)item {
  Send(item.representedObject);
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

static NSMenu *TrayMenu(void) {
  NSMenu *menu = [[NSMenu alloc] init];
  for (NSDictionary *day in view[@"days"]) {
    if (day[@"heading"]) [menu addItem:[NSMenuItem sectionHeaderWithTitle:day[@"heading"]]];
    for (NSDictionary *item in day[@"items"]) {
      Item(menu, item[@"label"], @{ @"event": @"selected", @"value": item[@"index"] });
    }
  }
  if (menu.numberOfItems) [menu addItem:NSMenuItem.separatorItem];
  Item(menu, @"Open MyCal Next", @{ @"event": @"show" });
  if (update) Item(menu, [NSString stringWithFormat:@"Restart to Update (%@)", update], @{ @"event": @"restart" });
  [menu addItem:NSMenuItem.separatorItem];
  Item(menu, @"Quit MyCal Completely", @{ @"event": @"quit" });
  return menu;
}

static void DrawTray(void) {
  tray.button.title = view[@"title"] ?: @"";
  tray.menu = TrayMenu();
}

bool calendar_menus(bool testing) {
  desktop = [MyCalDesktop new];
  BOOL dock = AddDelegateAction(@selector(applicationDockMenu:));
  BOOL quit = AddDelegateAction(@selector(applicationShouldTerminate:));
  if (!testing) return dock && quit;
  NSMenu *menu = [NSApp.delegate applicationDockMenu:NSApp];
  NSMenu *trayMenu = TrayMenu();
  return dock && quit && [menu.itemArray.firstObject.representedObject[@"event"] isEqual:@"quit"]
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
    [center getNotificationCategoriesWithCompletionHandler:^(NSSet *categories) {
      [center setNotificationCategories:[categories setByAddingObject:category]];
      [center addNotificationRequest:[UNNotificationRequest requestWithIdentifier:token.stringValue content:content trigger:nil]
          withCompletionHandler:^(NSError *failure) {
            if (failure) Send(@{ @"event": @"notice", @"id": token, @"value": @"dismiss" });
          }];
    }];
  }];
}

bool calendar_login(void) {
  return SMAppService.mainAppService.status == SMAppServiceStatusEnabled;
}

bool calendar_at_login(void) {
  NSAppleEventDescriptor *event = NSAppleEventManager.sharedAppleEventManager.currentAppleEvent;
  return [event paramDescriptorForKeyword:keyAEPropData].enumCodeValue == keyAELaunchedAsLogInItem;
}

void calendar_start(const unsigned char *icon, size_t length) {
  if (NSBundle.mainBundle.bundleIdentifier) UNUserNotificationCenter.currentNotificationCenter.delegate = desktop;
  running = [NSMutableSet set];
  tray = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
  NSImage *image = [[NSImage alloc] initWithData:[NSData dataWithBytes:icon length:length]];
  image.template = YES;
  image.size = NSMakeSize(18, 18);
  tray.button.image = image;
  tray.button.imagePosition = NSImageLeft;
  tray.button.toolTip = @"MyCal Next";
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
    NSString *style = [NSUserDefaults.standardUserDefaults stringForKey:@"AppleIconAppearanceTheme"];
    if ([style hasPrefix:@"Clear"] || [style hasPrefix:@"Tinted"]) {
      NSApp.applicationIconImage = nil;
      return;
    }
    NSString *prefix = @"data:image/png;base64,";
    if (![value hasPrefix:prefix]) return;
    NSData *png = [[NSData alloc] initWithBase64EncodedString:[value substringFromIndex:prefix.length] options:0];
    if (png) NSApp.applicationIconImage = [[NSImage alloc] initWithData:png];
  } else if ([op isEqualToString:@"login"]) {
    SMAppService *service = SMAppService.mainAppService;
    if ([value boolValue] != calendar_login()) {
      if ([value boolValue]) [service registerAndReturnError:nil];
      else [service unregisterAndReturnError:nil];
    }
    Send(@{ @"event": @"login", @"value": @(calendar_login()) });
  } else if ([op isEqualToString:@"copy"]) {
    [NSPasteboard.generalPasteboard clearContents];
    [NSPasteboard.generalPasteboard setString:value forType:NSPasteboardTypeString];
    Reply(token, nil);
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
  }
}

void calendar_refuse(const char *message) {
  if (calendar_at_login()) return;
  NSAlert *alert = [NSAlert new];
  alert.messageText = @"Cannot open MyCal Next";
  alert.informativeText = [NSString stringWithUTF8String:message];
  [alert runModal];
}
