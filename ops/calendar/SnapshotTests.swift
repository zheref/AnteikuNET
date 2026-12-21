import Foundation

@main
struct SnapshotTests {
    static func testCalendarSelection() {
        let suite = "kazoku-tests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }

        precondition(CalendarSelection.load(from: defaults).isEmpty)
        defaults.set("", forKey: "calendar")
        precondition(CalendarSelection.load(from: defaults).isEmpty)
        defaults.set("legacy", forKey: "calendar")
        precondition(CalendarSelection.load(from: defaults) == ["legacy"])
        defaults.set(["home", 1] as [Any], forKey: "calendars")
        precondition(CalendarSelection.load(from: defaults).isEmpty)
        defaults.set([String](), forKey: "calendars")
        precondition(CalendarSelection.load(from: defaults).isEmpty)

        let ids = ["work", "", "missing", "home", "work", "  "]
        let expected = ["work", "missing", "home"]
        defaults.set(ids, forKey: "calendars")
        precondition(CalendarSelection.load(from: defaults) == expected)
        CalendarSelection.save(ids, to: defaults)
        precondition(defaults.object(forKey: "calendar") == nil)
        precondition(defaults.stringArray(forKey: "calendars") == expected)

        let available = ["home": 1, "work": 2, "other": 3]
        var lookedUp = [String]()
        func lookup(_ id: String) -> Int? {
            lookedUp.append(id)
            return available[id]
        }
        precondition(CalendarSelection.resolve(ids, lookup: lookup) == [2, 1])
        precondition(lookedUp == expected)
        precondition(CalendarSelection.resolve(["missing"], lookup: lookup).isEmpty)
        lookedUp.removeAll()
        precondition(CalendarSelection.resolve([], lookup: lookup).isEmpty && lookedUp.isEmpty)

        CalendarSelection.save([], to: defaults)
        precondition(CalendarSelection.load(from: defaults).isEmpty)
        defaults.set("legacy", forKey: "calendar")
        CalendarSelection.clear(from: defaults)
        precondition(defaults.object(forKey: "calendar") == nil)
        precondition(defaults.object(forKey: "calendars") == nil)
        print("PASS · calendar selection, legacy preferences, missing calendars and stop")
    }

    static func main() async throws {
        umask(0o077)
        testCalendarSelection()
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
        func requireConsent(for snapshot: Snapshot) throws {
            precondition(file.consentURL.lastPathComponent == "calendar-share.json")
            let attrs = try manager.attributesOfItem(atPath: file.consentURL.path)
            precondition(attrs[.posixPermissions] as? Int == 0o600)
            let marker = try JSONDecoder().decode([String: Int64].self, from: Data(contentsOf: file.consentURL))
            precondition(marker == ["timestamp": snapshot.timestamp])
        }
        let data = try Data(contentsOf: file.url)
        let raw = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        let events = raw["events"] as! [[String: Any]]
        precondition(Set(raw.keys) == ["timestamp", "events"])
        precondition(events.count == 2 && events.allSatisfy { Set($0.keys) == ["title", "start", "end", "allDay"] })
        let snapshot = try JSONDecoder().decode(Snapshot.self, from: data)
        precondition(snapshot.timestamp == 1_900_000_000_000)
        try requireConsent(for: snapshot)
        precondition(snapshot.events[0].title == "Meeting" && !snapshot.events[0].allDay)
        precondition(snapshot.events[0].start == snapshot.timestamp + 60000)
        precondition(snapshot.events[0].end == snapshot.timestamp + 120000)
        precondition(snapshot.events[1].allDay)

        try file.write([], now: now.addingTimeInterval(60))
        let replacement = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: file.url))
        precondition(replacement.events.isEmpty && replacement.timestamp != snapshot.timestamp)
        try requireConsent(for: replacement)
        try file.clear()
        precondition(!manager.fileExists(atPath: file.url.path) && !manager.fileExists(atPath: file.consentURL.path))
        try file.clear()
        for (blocked, removable) in [(file.url, file.consentURL), (file.consentURL, file.url)] {
            try file.write([timed], now: now)
            try manager.removeItem(at: blocked)
            try manager.createDirectory(at: blocked, withIntermediateDirectories: false)
            do {
                try file.clear()
                fatalError("Deletion failures must reach the caller")
            } catch is POSIXError {
                precondition(manager.fileExists(atPath: blocked.path))
                precondition(!manager.fileExists(atPath: removable.path))
            }
            try manager.removeItem(at: blocked)
        }
        try file.write([timed], now: now)
        let link = base.appendingPathComponent("link")
        try manager.createSymbolicLink(at: link, withDestinationURL: folder)
        do {
            try SnapshotFile(url: link.appendingPathComponent("calendar.json")).clear()
            fatalError("A symlinked parent must not be traversed")
        } catch is POSIXError {
            precondition(manager.fileExists(atPath: file.url.path))
            try requireConsent(for: snapshot)
        }
        print("PASS · event filtering, private snapshot, paired publication, independent cleanup and symlink refusal")
        try await CalendarControlTests.run()
    }
}
