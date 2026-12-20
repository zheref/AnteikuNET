import Foundation

struct CalendarLaunch {
    private enum Phase { case starting, rejected, paused, ready, quitting }
    private var phase = Phase.starting
    private(set) var choosing = false
    var rejected: Bool { phase == .rejected }
    var canSync: Bool { phase == .ready }
    // AppKit can deliver URLs before launch completes. nil means a normal app launch.
    private var initialRequest: Bool?

    mutating func open(_ urls: [URL]) -> Bool {
        let requested = urls.contains { $0.absoluteString == "anteikunet-kazoku://choose-calendars" }
        if phase != .starting { return !rejected && requested }
        initialRequest = requested || initialRequest == true
        return false
    }

    mutating func finishLaunching() -> Bool {
        guard phase == .starting else { return false }
        if let requested = initialRequest {
            phase = requested ? .paused : .rejected
            return requested
        }
        phase = .ready
        return false
    }

    mutating func beginChoosing() -> Bool {
        guard !choosing, phase == .ready || phase == .paused else { return false }
        choosing = true
        return true
    }

    mutating func confirmShare() {
        if choosing { phase = .ready }
    }

    mutating func endChoosing() { choosing = false }

    mutating func rejectDuplicate() { phase = .rejected }

    // Quit from the menu opts out until the next login. System logout or restart
    // can keep the last successful publication while the user is signed out.
    mutating func quit() { phase = .quitting }
    func keepOnTermination(synced: Bool, authorized: Bool, selection: [String]) -> Bool {
        canSync && synced && authorized && !selection.isEmpty
    }
}

// Keep the opaque EventKit identifiers inside this process. Only the indices for
// one specific revision of the catalog can be used by the dashboard.
struct CalendarRow: Equatable {
    let id: String
    let label: String
}

struct CalendarCatalog: Equatable {
    let rows: [CalendarRow]
    let selection: [String]
    let authorized: Bool
    let enabled: Bool
    var cleanupPending = false
}

final class CalendarControl {
    private var previous: CalendarCatalog?
    private var revision = UUID().uuidString

    private func observe(_ catalog: CalendarCatalog) {
        if previous != catalog {
            revision = UUID().uuidString
            previous = catalog
        }
    }

    static func error(_ code: String) -> Data {
        Data("{\"error\":\"\(code)\"}".utf8)
    }

    private static func label(_ value: String) -> String {
        guard value.utf16.count > 512 else { return value }
        // Leave room for the ellipsis and avoid splitting a surrogate pair.
        return String(decoding: value.utf16.prefix(511), as: UTF16.self) + "…"
    }

    func respond(_ data: Data, read: () -> (CalendarCatalog, Bool), apply: ([String]) -> Bool) -> Data {
        guard let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let action = request["action"] as? String else { return Self.error("invalid") }
        var (catalog, synced) = read()
        observe(catalog)
        switch action {
        case "list":
            guard request.count == 1 else { return Self.error("invalid") }
        case "share", "stop":
            let share = action == "share"
            guard request.count == (share ? 3 : 2), let expected = request["revision"] as? String,
                  UUID(uuidString: expected) != nil else { return Self.error("invalid") }
            guard revision == expected else { return Self.error("stale") }
            var selected = [String]()
            if share {
                guard catalog.authorized else { return Self.error("permission") }
                guard let ids = request["ids"] as? [NSNumber], !ids.isEmpty, catalog.rows.count <= 500,
                      ids.allSatisfy({ CFGetTypeID($0) != CFBooleanGetTypeID() &&
                          catalog.rows.indices.contains($0.intValue) && $0 == NSNumber(value: $0.intValue) }),
                      Set(ids).count == ids.count else { return Self.error("invalid") }
                selected = ids.map { catalog.rows[$0.intValue].id }
            }
            // Stop must also work when Calendar access has been revoked.
            let success = apply(selected)
            (catalog, synced) = read()
            observe(catalog)
            guard success, catalog.selection == selected else { return Self.error("failed") }
        default:
            return Self.error("invalid")
        }

        // Never silently omit part of a selection that Share would replace.
        guard catalog.rows.count <= 500 else { return Self.error("failed") }
        let saved = Set(catalog.selection)
        let calendars: [[String: Any]] = catalog.rows.enumerated().map { index, row in
            ["id": index, "label": Self.label(row.label), "selected": saved.contains(row.id)]
        }
        let missing = saved.subtracting(catalog.rows.map(\.id)).count
        let sharing = catalog.enabled && catalog.authorized && saved.count > missing
        let result: [String: Any] = [
            "revision": revision, "calendars": calendars, "missing": missing, "sharing": sharing,
            "authorized": catalog.authorized, "synced": sharing && synced,
            "cleanupPending": catalog.cleanupPending
        ]
        return (try? JSONSerialization.data(withJSONObject: result)) ?? Self.error("failed")
    }
}
