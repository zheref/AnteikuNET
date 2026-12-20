import Foundation

enum CalendarSelection {
    private static let key = "calendars"
    private static let legacyKey = "calendar"

    private static func normalized(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && seen.insert($0).inserted }
    }

    static func load(from defaults: UserDefaults) -> [String] {
        // An empty or invalid selection must never reactivate a previous calendar.
        if let value = defaults.object(forKey: key) {
            return normalized(value as? [String] ?? [])
        }
        guard let id = defaults.object(forKey: legacyKey) as? String else { return [] }
        return normalized([id])
    }

    static func save(_ ids: [String], to defaults: UserDefaults) {
        defaults.set(normalized(ids), forKey: key)
        defaults.removeObject(forKey: legacyKey)
    }

    static func clear(from defaults: UserDefaults) {
        defaults.removeObject(forKey: legacyKey)
        defaults.removeObject(forKey: key)
    }

    static func resolve<T>(_ ids: [String], lookup: (String) -> T?) -> [T] {
        normalized(ids).compactMap(lookup)
    }
}

// Only these fields cross from the logged-in Mac session to the local dashboard.
struct Entry: Codable {
    let title: String
    let start: Int64
    let end: Int64
    let allDay: Bool

    init?(title: String?, start: Date?, end: Date?, allDay: Bool, cancelled: Bool, now: Date, until: Date) {
        guard !cancelled, let start, let end, end >= start, end > now, start < until else { return nil }
        self.title = String((title ?? "").prefix(240))
        self.start = Int64(start.timeIntervalSince1970 * 1000)
        self.end = Int64(end.timeIntervalSince1970 * 1000)
        self.allDay = allDay
    }
}

struct Snapshot: Codable {
    let timestamp: Int64
    let events: [Entry]
}

struct SnapshotFile {
    let url: URL
    var consentURL: URL { url.deletingLastPathComponent().appendingPathComponent("calendar-share.json") }

    func write(_ entries: [Entry], now: Date) throws {
        let snapshot = Snapshot(timestamp: Int64(now.timeIntervalSince1970 * 1000), events: entries)
        let data = try JSONEncoder().encode(snapshot)
        guard data.count <= 2_000_000 && entries.count <= 5000 else { throw CocoaError(.fileWriteOutOfSpace) }
        try ensurePrivateDirectory()
        let manager = FileManager.default
        try data.write(to: url, options: .atomic)
        try manager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        // The server requires both private files to have the same timestamp.
        // A crash between replacements leaves the new copy unpublished.
        let consent = try JSONEncoder().encode(["timestamp": snapshot.timestamp])
        try consent.write(to: consentURL, options: .atomic)
        try manager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: consentURL.path)
    }

    func ensurePrivateDirectory() throws {
        let directory = url.deletingLastPathComponent()
        let manager = FileManager.default
        try manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let attrs = try manager.attributesOfItem(atPath: directory.path)
        guard attrs[.type] as? FileAttributeType == .typeDirectory,
              attrs[.ownerAccountID] as? UInt32 == getuid(),
              attrs[.posixPermissions] as? Int == 0o700 else { throw CocoaError(.fileWriteNoPermission) }
    }

    func clear() throws {
        // Revoke first. Attempt both removals even when one file is inaccessible.
        // Never follow a symlink to a different folder or recursively remove a directory.
        let directory = open(url.deletingLastPathComponent().path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard directory >= 0 else {
            if errno == ENOENT { return }
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        defer { close(directory) }
        var failure: POSIXError?
        for file in [consentURL, url] {
            if unlinkat(directory, file.lastPathComponent, 0) != 0 && errno != ENOENT {
                failure = POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            }
        }
        if let failure { throw failure }
    }
}
