// Reads calendars and events from EventKit for the Electron app.
// Every command prints one JSON value to stdout. Failures print a message
// to stderr and exit with status 1.
//
//   eventkit-helper status
//   eventkit-helper request-access
//   eventkit-helper calendars
//   eventkit-helper events <start ISO 8601> <end ISO 8601>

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

struct EventInfo: Encodable {
    let id: String
    let calendarId: String
    let title: String
    let start: Date
    let end: Date
    let allDay: Bool
    let busy: Bool
    let declined: Bool
    let recurring: Bool
    let editable: Bool
    let location: String?
    let notes: String?
    let url: String?
}

struct Failure: Error {
    let message: String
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

func eventInfo(_ event: EKEvent) -> EventInfo {
    let declined = event.attendees?.contains { $0.isCurrentUser && $0.participantStatus == .declined } ?? false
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
        declined: declined,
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

    case "events":
        try requireAccess()
        guard arguments.count == 3 else { throw Failure(message: "Usage: events <start> <end>") }
        let predicate = store.predicateForEvents(
            withStart: try parseDate(arguments[1]), end: try parseDate(arguments[2]), calendars: nil)
        return store.events(matching: predicate)
            .filter { $0.status != .canceled }
            .map(eventInfo)

    default:
        throw Failure(message: "Usage: eventkit-helper status | request-access | calendars | events <start> <end>")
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
