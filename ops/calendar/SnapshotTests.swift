import Foundation

@main
struct SnapshotTests {
    static func main() throws {
        umask(0o077)
        let manager = FileManager.default
        let base = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? manager.removeItem(at: base) }
        let folder = base.appendingPathComponent("kazoku")
        let file = SnapshotFile(url: folder.appendingPathComponent("calendar.json"))
        let now = Date(timeIntervalSince1970: 1_900_000_000)
        let limit = now.addingTimeInterval(90 * 86400)
        func sample(_ start: TimeInterval, _ end: TimeInterval, allDay: Bool = false, cancelled: Bool = false) -> Entry? {
            Entry(title: "Meeting", start: now.addingTimeInterval(start), end: now.addingTimeInterval(end),
                  allDay: allDay, cancelled: cancelled, now: now, until: limit)
        }

        precondition(sample(5, 6, cancelled: true) == nil)
        precondition(sample(-5, 0) == nil)
        precondition(sample(20, 10) == nil)
        precondition(sample(90 * 86400, 91 * 86400) == nil)
        let timed = sample(60, 120)!
        let ongoing = sample(-3600, 82800, allDay: true)!
        try file.clear()
        try file.write([timed, ongoing], now: now)
        let attributes = try manager.attributesOfItem(atPath: file.url.path)
        let parent = try manager.attributesOfItem(atPath: folder.path)
        precondition(attributes[.posixPermissions] as? Int == 0o600)
        precondition(parent[.posixPermissions] as? Int == 0o700)
        let data = try Data(contentsOf: file.url)
        let raw = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        let events = raw["events"] as! [[String: Any]]
        precondition(Set(raw.keys) == ["timestamp", "events"])
        precondition(events.count == 2 && events.allSatisfy { Set($0.keys) == ["title", "start", "end", "allDay"] })
        let snapshot = try JSONDecoder().decode(Snapshot.self, from: data)
        precondition(snapshot.timestamp == 1_900_000_000_000)
        precondition(snapshot.events[0].title == "Meeting" && !snapshot.events[0].allDay)
        precondition(snapshot.events[0].start == snapshot.timestamp + 60000)
        precondition(snapshot.events[0].end == snapshot.timestamp + 120000)
        precondition(snapshot.events[1].allDay)

        try file.write([], now: now.addingTimeInterval(60))
        let replacement = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: file.url))
        precondition(replacement.events.isEmpty)
        try file.clear()
        precondition(!manager.fileExists(atPath: file.url.path))
        try file.clear()
        try manager.createDirectory(at: file.url, withIntermediateDirectories: false)
        do {
            try file.clear()
            fatalError("Deletion failures must reach the caller")
        } catch is POSIXError {
            precondition(manager.fileExists(atPath: file.url.path))
        }
        print("PASS · event filtering, private snapshot, replacement, removal and cleanup errors")
    }
}
