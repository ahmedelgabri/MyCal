// Reads calendars and events from EventKit for the Electron app.
// Every command prints one JSON value to stdout. Failures print a message
// to stderr and exit with status 1.
//
//   eventkit-helper status
//   eventkit-helper request-access
//   eventkit-helper calendars
//   eventkit-helper events <start ISO 8601> <end ISO 8601>
//   eventkit-helper create   < {"calendarId", "fields"}
//   eventkit-helper update   < {"eventId", "occurrenceStart", "scope", "fields", "startShift", "endShift"}
//   eventkit-helper delete   < {"eventId", "occurrenceStart", "scope"}
//   eventkit-helper set-color < {"calendarId", "color": "#rrggbb"}
//
// Writes read JSON from stdin, so event text never appears in process arguments.

import AppKit
import EventKit
import Foundation

struct CalendarInfo: Encodable {
    let id: String
    let title: String
    /// The account the calendar belongs to, such as "iCloud" or an Exchange address.
    let source: String
    let color: String
    let writable: Bool
}

struct GuestInfo: Encodable {
    let email: String
    let name: String?
    let response: String
    let `self`: Bool?
    let organizer: Bool?
}

struct EventInfo: Encodable {
    let id: String
    let calendarId: String
    let title: String
    let start: Date
    let end: Date
    let allDay: Bool
    let busy: Bool
    let response: String?
    let guests: [GuestInfo]?
    let reminders: [Int]?
    let recurring: Bool
    let editable: Bool
    let location: String?
    let notes: String?
    let url: String?
}

struct Failure: Error {
    let message: String
}

/// Dates follow the app: ISO 8601 instants, or `yyyy-MM-dd` with an exclusive end for all-day events.
struct Fields: Decodable {
    let title: String
    let start: String
    let end: String
    let allDay: Bool
    let busy: Bool
    let location: String?
    /// Only present when the user changed the notes.
    let notes: String?
    /// Makes the event the first of a series.
    let `repeat`: RepeatRule?
}

struct RepeatRule: Decodable {
    let unit: String
    let interval: Int
    /// 0 is Sunday.
    let weekdays: [Int]?
    /// The last day, as YYYY-MM-DD.
    let until: String?
    let count: Int?
}

struct CreateRequest: Decodable {
    let calendarId: String
    let fields: Fields
}

struct UpdateRequest: Decodable {
    let eventId: String
    let occurrenceStart: String
    let scope: String
    let fields: Fields
    /// Wall-clock seconds the occurrence moved; applied to the series for scope "all".
    let startShift: Double
    let endShift: Double
}

struct ColorRequest: Decodable {
    let calendarId: String
    let color: String
}

func cgColor(hex: String) throws -> CGColor {
    let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
    guard digits.count == 6, let value = UInt32(digits, radix: 16) else { throw Failure(message: "Invalid color: \(hex)") }
    let channel = { (shift: UInt32) in CGFloat((value >> shift) & 0xff) / 255 }
    return CGColor(srgbRed: channel(16), green: channel(8), blue: channel(0), alpha: 1)
}

struct MoveRequest: Decodable {
    let eventId: String
    let occurrenceStart: String
    let calendarId: String
}

struct DeleteRequest: Decodable {
    let eventId: String
    let occurrenceStart: String
    let scope: String
}

func readRequest<T: Decodable>(_ type: T.Type) throws -> T {
    try JSONDecoder().decode(type, from: FileHandle.standardInput.readDataToEndOfFile())
}

func localDay(_ text: String) throws -> Date {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.timeZone = .current
    formatter.dateFormat = "yyyy-MM-dd"
    guard let date = formatter.date(from: text) else { throw Failure(message: "Invalid date: \(text)") }
    return date
}

func recurrenceRule(_ rule: RepeatRule) throws -> EKRecurrenceRule {
    let frequencies: [String: EKRecurrenceFrequency] = ["day": .daily, "week": .weekly, "month": .monthly, "year": .yearly]
    guard let frequency = frequencies[rule.unit] else { throw Failure(message: "Unknown repeat unit \(rule.unit)") }
    var end: EKRecurrenceEnd?
    if let count = rule.count {
        end = EKRecurrenceEnd(occurrenceCount: count)
    } else if let until = rule.until {
        // Through the end of that day.
        end = EKRecurrenceEnd(end: try localDay(until).addingTimeInterval(86_399))
    }
    // EventKit counts weekdays from 1 for Sunday.
    let days = rule.unit == "week"
        ? rule.weekdays?.compactMap { EKWeekday(rawValue: $0 + 1) }.map { EKRecurrenceDayOfWeek($0) }
        : nil
    return EKRecurrenceRule(
        recurrenceWith: frequency, interval: max(rule.interval, 1), daysOfTheWeek: days, daysOfTheMonth: nil,
        monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: end)
}

func apply(_ fields: Fields, to event: EKEvent, timesToo: Bool = true) throws {
    event.title = fields.title
    if let rule = fields.`repeat` { event.recurrenceRules = [try recurrenceRule(rule)] }
    event.location = fields.location
    event.availability = fields.busy ? .busy : .free
    if let notes = fields.notes { event.notes = notes }
    guard timesToo else { return }
    event.isAllDay = fields.allDay
    if fields.allDay {
        event.startDate = try localDay(fields.start)
        // EventKit ends all-day events inside their last day; the app's end is the day after.
        event.endDate = try localDay(fields.end).addingTimeInterval(-1)
    } else {
        event.startDate = try parseDate(fields.start)
        event.endDate = try parseDate(fields.end)
    }
}

/// Finds one occurrence: recurring events share an identifier, so the start time picks the right one.
func occurrence(_ store: EKEventStore, id: String, start: String) throws -> EKEvent {
    let date = try start.count == 10 ? localDay(start) : parseDate(start)
    let predicate = store.predicateForEvents(withStart: date.addingTimeInterval(-1), end: date.addingTimeInterval(1), calendars: nil)
    guard let event = store.events(matching: predicate).first(where: {
        $0.eventIdentifier == id && abs($0.startDate.timeIntervalSince(date)) < 1
    }) else {
        throw Failure(message: "Event not found; it may have changed in Calendar. Reload and try again.")
    }
    return event
}

/// For scope "all", the series is edited through its first occurrence with span .futureEvents.
func series(_ store: EKEventStore, of event: EKEvent) -> EKEvent {
    guard event.hasRecurrenceRules, let id = event.eventIdentifier, let first = store.event(withIdentifier: id) else { return event }
    return first
}

func statusName(_ status: EKAuthorizationStatus) -> String {
    switch status {
    case .fullAccess: "granted"
    case .notDetermined: "notDetermined"
    case .writeOnly: "writeOnly"
    case .denied, .restricted: "denied"
    @unknown default: "denied"
    }
}

func hex(_ color: CGColor) -> String {
    guard let rgb = NSColor(cgColor: color)?.usingColorSpace(.sRGB) else { return "#8e8e93" }
    let channel = { (value: CGFloat) in Int((value * 255).rounded()) }
    return String(format: "#%02x%02x%02x", channel(rgb.redComponent), channel(rgb.greenComponent), channel(rgb.blueComponent))
}

func requireAccess() throws {
    let status = EKEventStore.authorizationStatus(for: .event)
    guard status == .fullAccess else {
        throw Failure(message: "No full calendar access (status: \(statusName(status)))")
    }
}

func parseDate(_ text: String) throws -> Date {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = formatter.date(from: text) { return date }
    formatter.formatOptions = [.withInternetDateTime]
    if let date = formatter.date(from: text) { return date }
    throw Failure(message: "Invalid date: \(text)")
}

/// The app's names for the user's answer to an invitation; nil when the user is not a guest.
func inviteResponse(_ status: EKParticipantStatus?) -> String? {
    switch status {
    case .pending: return "pending"
    case .accepted: return "accepted"
    case .tentative: return "maybe"
    case .declined: return "declined"
    default: return nil
    }
}

/// A guest's answer. EventKit has more states (delegated, in process); the app shows those as no answer yet.
func guestResponse(_ status: EKParticipantStatus) -> String {
    switch status {
    case .accepted, .completed: return "accepted"
    case .tentative: return "maybe"
    case .declined: return "declined"
    default: return "pending"
    }
}

/// The people invited. Rooms and resources are left out. A guest's address is a mailto: URL.
func guestInfos(_ event: EKEvent) -> [GuestInfo]? {
    guard let attendees = event.attendees, !attendees.isEmpty else { return nil }
    return attendees
        .filter { $0.participantType == .person || $0.participantType == .unknown }
        .map { guest in
            GuestInfo(
                email: guest.url.scheme == "mailto" ? String(guest.url.absoluteString.dropFirst("mailto:".count)) : "",
                name: guest.name,
                response: guestResponse(guest.participantStatus),
                self: guest.isCurrentUser ? true : nil,
                organizer: guest.participantRole == .chair ? true : nil
            )
        }
}

/// Alert times in minutes before the start. Alarms at a fixed date or tied to a place are left out.
func reminderMinutes(_ event: EKEvent) -> [Int]? {
    guard let alarms = event.alarms, !alarms.isEmpty else { return nil }
    let minutes = alarms
        .filter { $0.absoluteDate == nil && $0.structuredLocation == nil }
        .map { Int((-$0.relativeOffset / 60).rounded()) }
        .filter { $0 >= 0 }
    return minutes.isEmpty ? nil : minutes
}

func eventInfo(_ event: EKEvent) -> EventInfo {
    let response = inviteResponse(event.attendees?.first { $0.isCurrentUser }?.participantStatus)
    // Every occurrence of a recurring event shares one eventIdentifier.
    let occurrence = Int(event.startDate.timeIntervalSince1970)
    return EventInfo(
        id: "\(event.eventIdentifier ?? event.calendarItemIdentifier)@\(occurrence)",
        calendarId: event.calendar.calendarIdentifier,
        title: event.title ?? "",
        start: event.startDate,
        end: event.endDate,
        allDay: event.isAllDay,
        busy: event.availability != .free,
        response: response,
        guests: guestInfos(event),
        reminders: reminderMinutes(event),
        recurring: event.hasRecurrenceRules,
        // Invitations from others can only be answered, not changed.
        editable: event.calendar.allowsContentModifications && (event.organizer?.isCurrentUser ?? true),
        location: event.location,
        notes: event.notes,
        url: event.url?.absoluteString
    )
}

func run(_ arguments: [String]) async throws -> any Encodable {
    let store = EKEventStore()

    switch arguments.first {
    case "status":
        return ["status": statusName(EKEventStore.authorizationStatus(for: .event))]

    case "request-access":
        _ = try await store.requestFullAccessToEvents()
        return ["status": statusName(EKEventStore.authorizationStatus(for: .event))]

    case "calendars":
        try requireAccess()
        return store.calendars(for: .event).map {
            CalendarInfo(
                id: $0.calendarIdentifier, title: $0.title, source: $0.source?.title ?? "", color: hex($0.cgColor),
                writable: $0.allowsContentModifications)
        }

    case "watch":
        try requireAccess()
        // MyCal holds the other end of the input. When MyCal goes, the watcher goes too.
        Thread.detachNewThread {
            while !FileHandle.standardInput.availableData.isEmpty {}
            exit(0)
        }
        // A store reports changes only after it has read from the database.
        _ = store.calendars(for: .event)
        for await _ in NotificationCenter.default.notifications(named: .EKEventStoreChanged) {
            FileHandle.standardOutput.write(Data("changed\n".utf8))
        }
        return ["ok": true]

    case "events":
        try requireAccess()
        guard arguments.count == 3 else { throw Failure(message: "Usage: events <start> <end>") }
        let predicate = store.predicateForEvents(
            withStart: try parseDate(arguments[1]), end: try parseDate(arguments[2]), calendars: nil)
        return store.events(matching: predicate)
            .filter { $0.status != .canceled }
            .map(eventInfo)

    case "create":
        try requireAccess()
        let request = try readRequest(CreateRequest.self)
        guard let calendar = store.calendar(withIdentifier: request.calendarId) else {
            throw Failure(message: "Calendar not found")
        }
        let event = EKEvent(eventStore: store)
        event.calendar = calendar
        try apply(request.fields, to: event)
        try store.save(event, span: request.fields.`repeat` == nil ? .thisEvent : .futureEvents, commit: true)
        return eventInfo(event)

    case "update":
        try requireAccess()
        let request = try readRequest(UpdateRequest.self)
        let found = try occurrence(store, id: request.eventId, start: request.occurrenceStart)
        if request.scope == "all" && found.hasRecurrenceRules {
            let first = series(store, of: found)
            try apply(request.fields, to: first, timesToo: false)
            first.startDate = first.startDate.addingTimeInterval(request.startShift)
            first.endDate = first.endDate.addingTimeInterval(request.endShift)
            try store.save(first, span: .futureEvents, commit: true)
            return eventInfo(first)
        }
        try apply(request.fields, to: found)
        try store.save(found, span: request.fields.`repeat` == nil ? .thisEvent : .futureEvents, commit: true)
        // The event's ID includes its start, so the caller needs the new one.
        return eventInfo(found)

    case "set-color":
        try requireAccess()
        let request = try readRequest(ColorRequest.self)
        guard let calendar = store.calendar(withIdentifier: request.calendarId) else {
            throw Failure(message: "Calendar not found")
        }
        calendar.cgColor = try cgColor(hex: request.color)
        try store.saveCalendar(calendar, commit: true)
        return ["ok": true]

    case "move":
        try requireAccess()
        let request = try readRequest(MoveRequest.self)
        let found = try occurrence(store, id: request.eventId, start: request.occurrenceStart)
        guard let calendar = store.calendar(withIdentifier: request.calendarId) else {
            throw Failure(message: "Calendar not found")
        }
        if found.hasRecurrenceRules { throw Failure(message: "Recurring events cannot move to another calendar yet") }
        found.calendar = calendar
        try store.save(found, span: .thisEvent, commit: true)
        return eventInfo(found)

    case "delete":
        try requireAccess()
        let request = try readRequest(DeleteRequest.self)
        let found = try occurrence(store, id: request.eventId, start: request.occurrenceStart)
        if request.scope == "all" && found.hasRecurrenceRules {
            try store.remove(series(store, of: found), span: .futureEvents, commit: true)
        } else {
            try store.remove(found, span: .thisEvent, commit: true)
        }
        return ["ok": true]

    default:
        throw Failure(message: "Usage: eventkit-helper status | request-access | calendars | events <start> <end> | watch | create | update | move | delete")
    }
}

do {
    let result = try await run(Array(CommandLine.arguments.dropFirst()))
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    FileHandle.standardOutput.write(try encoder.encode(result))
} catch {
    let message = (error as? Failure)?.message ?? error.localizedDescription
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
