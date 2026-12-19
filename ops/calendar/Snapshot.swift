import Foundation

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

    func write(_ entries: [Entry], now: Date) throws {
        let snapshot = Snapshot(timestamp: Int64(now.timeIntervalSince1970 * 1000), events: entries)
        let data = try JSONEncoder().encode(snapshot)
        guard data.count <= 2_000_000 && entries.count <= 5000 else { throw CocoaError(.fileWriteOutOfSpace) }
        let directory = url.deletingLastPathComponent()
        let manager = FileManager.default
        try manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let attrs = try manager.attributesOfItem(atPath: directory.path)
        guard attrs[.type] as? FileAttributeType == .typeDirectory,
              attrs[.ownerAccountID] as? UInt32 == getuid(),
              attrs[.posixPermissions] as? Int == 0o700 else { throw CocoaError(.fileWriteNoPermission) }
        try data.write(to: url, options: .atomic)
        try manager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }

    func clear() throws {
        // Do not recursively delete anything if a directory is found at the file path.
        if unlink(url.path) != 0 && errno != ENOENT { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
    }
}
