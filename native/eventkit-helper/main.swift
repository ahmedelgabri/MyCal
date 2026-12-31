// Every command prints one JSON value to stdout. Failures print a message
// to stderr and exit with status 1.
//
//   eventkit-helper contacts-status
//   eventkit-helper contacts-request
//   eventkit-helper contacts < {"text", "limit"}
//
import Contacts
import Foundation

struct Failure: Error {
    let message: String
}

func readRequest<T: Decodable>(_ type: T.Type) throws -> T {
    try JSONDecoder().decode(type, from: FileHandle.standardInput.readDataToEndOfFile())
}

func contactsStatusName(_ status: CNAuthorizationStatus) -> String {
    switch status {
    case .authorized: "granted"
    case .notDetermined: "notDetermined"
    default: "denied"
    }
}

struct ContactsRequest: Decodable {
    let text: String
    let limit: Int
}

struct ContactInfo: Encodable {
    let email: String
    let name: String?
}

/// The mail addresses of the people in Contacts whose name or address has the text; those that start
/// with it come first. Only names and addresses are read.
func matchingContacts(_ request: ContactsRequest) throws -> [ContactInfo] {
    guard CNContactStore.authorizationStatus(for: .contacts) == .authorized else {
        return []
    }
    let keys = [CNContactGivenNameKey, CNContactFamilyNameKey, CNContactOrganizationNameKey, CNContactEmailAddressesKey]
    let fetch = CNContactFetchRequest(keysToFetch: keys.map { $0 as CNKeyDescriptor })
    let text = request.text.lowercased()
    var starting: [ContactInfo] = []
    var containing: [ContactInfo] = []
    try CNContactStore().enumerateContacts(with: fetch) { contact, stop in
        let person = [contact.givenName, contact.familyName].filter { !$0.isEmpty }.joined(separator: " ")
        let name = person.isEmpty ? contact.organizationName : person
        let lowerName = name.lowercased()
        let nameStarts = lowerName.hasPrefix(text)
        let nameContains = !nameStarts && lowerName.contains(text)
        for address in contact.emailAddresses {
            let email = (address.value as String).lowercased()
            let found = ContactInfo(email: email, name: name.isEmpty ? nil : name)
            if nameStarts || email.hasPrefix(text) {
                starting.append(found)
                if starting.count >= request.limit {
                    stop.pointee = true
                    return
                }
            } else if nameContains || email.contains(text) {
                containing.append(found)
            }
        }
    }
    return Array((starting + containing).prefix(request.limit))
}

func run(_ arguments: [String]) async throws -> any Encodable {
    switch arguments.first {
    case "contacts-status":
        return ["status": contactsStatusName(CNContactStore.authorizationStatus(for: .contacts))]

    case "contacts-request":
        // Throws when the user says no; the status below says so too.
        _ = try? await CNContactStore().requestAccess(for: .contacts)
        return ["status": contactsStatusName(CNContactStore.authorizationStatus(for: .contacts))]

    case "contacts":
        return try matchingContacts(try readRequest(ContactsRequest.self))

    default:
        throw Failure(message: "Usage: eventkit-helper contacts-status | contacts-request | contacts")
    }
}

do {
    let result = try await run(Array(CommandLine.arguments.dropFirst()))
    let encoder = JSONEncoder()
    FileHandle.standardOutput.write(try encoder.encode(result))
} catch {
    let message = (error as? Failure)?.message ?? error.localizedDescription
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
