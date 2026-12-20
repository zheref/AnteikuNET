import Foundation
import Darwin

struct CalendarControlTests {
    typealias Object = [String: Any]

    static func testControl() {
        var normal = CalendarLaunch()
        precondition(!normal.finishLaunching() && normal.canSync)
        func retainsCopy(_ phase: CalendarLaunch, synced: Bool = true, allowed: Bool = true, ids: [String] = ["home"]) -> Bool {
            phase.keepOnTermination(synced: synced, authorized: allowed, selection: ids)
        }
        precondition(retainsCopy(normal))
        precondition(!retainsCopy(normal, synced: false))
        precondition(!retainsCopy(normal, allowed: false))
        precondition(!retainsCopy(normal, ids: []))
        var duplicate = normal
        duplicate.rejectDuplicate()
        precondition(duplicate.rejected && !duplicate.canSync)
        normal.quit()
        precondition(!retainsCopy(normal) && !normal.canSync && !normal.beginChoosing())
        var launch = CalendarLaunch()
        precondition(!launch.open([URL(string: "anteikunet-kazoku://choose-calendars")!]))
        precondition(launch.finishLaunching() && !launch.canSync)
        precondition(!retainsCopy(launch))
        precondition(launch.beginChoosing() && !launch.beginChoosing())
        launch.endChoosing()
        precondition(!launch.canSync)

        var control = CalendarControl()
        var rows = [CalendarRow(id: "private-a", label: "Account · Work"),
                    CalendarRow(id: "private-b", label: "Account · Work")]
        var selection = ["private-b", "missing"]
        var allowed = true
        var synced = false
        var failed = false
        var cleanupPending = false
        var writes = 0
        func request(_ action: String = "list", _ revision: String? = nil, _ ids: [Any]? = nil) -> Object {
            var command: Object = ["action": action]
            command["revision"] = revision
            command["ids"] = ids
            let reply = control.respond(try! JSONSerialization.data(withJSONObject: command), read: {
                (CalendarCatalog(rows: allowed ? rows : [], selection: selection, authorized: allowed,
                                 enabled: launch.canSync, cleanupPending: cleanupPending), synced)
            }, apply: { ids in
                writes += 1
                selection = ids
                cleanupPending = ids.isEmpty && failed
                if !ids.isEmpty {
                    precondition(launch.beginChoosing())
                    launch.confirmShare()
                    launch.endChoosing()
                }
                return !failed
            })
            precondition(!String(decoding: reply, as: UTF8.self).contains("private-"))
            return try! JSONSerialization.jsonObject(with: reply) as! Object
        }
        func revision() -> String { request()["revision"] as! String }
        let listing = request()
        let first = revision()
        let calendars = listing["calendars"] as! [Object]
        precondition(listing["revision"] as? String == first && listing["missing"] as? Int == 1)
        precondition(calendars.map { $0["selected"] as! Bool } == [false, true])
        precondition(listing["sharing"] as? Bool == false && listing["synced"] as? Bool == false)
        for ids: [Any] in [[], [0, 0], [2], [-1], [0.5], [true], ["0"], ["private-a"]] {
            precondition(request("share", first, ids)["error"] as? String == "invalid")
        }
        precondition(request("stop", first, [0])["error"] as? String == "invalid")
        rows.swapAt(0, 1)
        precondition(request("share", first, [1])["error"] as? String == "stale")
        let second = revision()
        selection = ["private-a"]
        precondition(request("stop", second)["error"] as? String == "stale")
        let third = revision()
        control = CalendarControl()
        precondition(request("stop", third)["error"] as? String == "stale" && writes == 0)

        let paused = revision()
        let saved = request("share", paused, [1])
        precondition(saved["revision"] as? String != paused && launch.canSync && selection == ["private-a"])
        precondition(saved["sharing"] as? Bool == true && saved["synced"] as? Bool == false)
        synced = true
        precondition(request()["synced"] as? Bool == true && revision() == saved["revision"] as? String)
        _ = request("share", revision(), [0, 1])
        precondition(selection == ["private-b", "private-a"])
        allowed = false
        precondition(request()["missing"] as? Int == 2 && (request()["calendars"] as! [Object]).isEmpty)
        precondition(request("share", revision(), [1])["error"] as? String == "permission")
        failed = true
        let beforeStop = revision()
        precondition(request("stop", beforeStop)["error"] as? String == "failed" && selection.isEmpty)
        let reloaded = request()
        precondition(reloaded["cleanupPending"] as? Bool == true && reloaded["sharing"] as? Bool == false)
        precondition(reloaded["missing"] as? Int == 0 && reloaded["revision"] as? String != beforeStop)
        failed = false
        let retry = request("stop", reloaded["revision"] as? String)
        precondition(retry["cleanupPending"] as? Bool == false && retry["sharing"] as? Bool == false)
        precondition(selection.isEmpty && request()["cleanupPending"] as? Bool == false)

        allowed = true
        rows = [CalendarRow(id: "private-a", label: String(repeating: "🗓", count: 513))]
        let long = (request()["calendars"] as! [Object])[0]
        precondition((long["label"] as! String).utf16.count <= 512)
        rows = Array(repeating: rows[0], count: 501)
        precondition(request()["error"] as? String == "failed")
        print("PASS · launch, revisions, index validation, denied access, sync and stop outcomes")
    }

    static func connectClient(_ path: String) -> Int32 {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        var addr = try! CalendarSocket.address(path)
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        precondition(result == 0)
        return fd
    }

    static func exchange(_ path: String, _ command: String) -> String {
        let fd = connectClient(path)
        defer { close(fd) }
        let bytes = Array(command.utf8)
        precondition(send(fd, bytes, bytes.count, 0) == bytes.count)
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while true {
            var p = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            precondition(poll(&p, 1, 4000) > 0)
            let count = recv(fd, &buffer, buffer.count, 0)
            if count == 0 { break }
            precondition(count > 0)
            data.append(contentsOf: buffer.prefix(count))
        }
        return String(decoding: data, as: UTF8.self)
    }

    @MainActor static func run() async throws {
        testControl()
        let manager = FileManager.default
        // Keep the path below the Darwin UNIX socket limit even on machines with long TMPDIRs.
        let dir = URL(fileURLWithPath: "/tmp").appendingPathComponent(UUID().uuidString)
        try manager.createDirectory(at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? manager.removeItem(at: dir) }
        let file = SnapshotFile(url: dir.appendingPathComponent("calendar.json"))
        let path = dir.appendingPathComponent("calendar.sock").path
        func refuses() -> Bool { (try? CalendarSocket(snapshot: file) { $0 }) == nil }
        precondition(chmod(dir.path, 0o755) == 0 && refuses())
        precondition(chmod(dir.path, 0o700) == 0)
        try Data("keep".utf8).write(to: URL(fileURLWithPath: path))
        precondition(refuses() && manager.fileExists(atPath: path))
        precondition(unlink(path) == 0 && symlink("calendar.json", path) == 0 && refuses())
        precondition(unlink(path) == 0)
        var stale = try CalendarSocket.address(path)
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        withUnsafePointer(to: &stale) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                precondition(bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) == 0)
            }
        }
        close(fd)
        precondition(chmod(path, 0o600) == 0)
        var calls = 0
        let server = try CalendarSocket(snapshot: file) { bytes in
            calls += 1
            return bytes
        }
        var info = stat()
        precondition(lstat(path, &info) == 0 && info.st_mode & 0o7777 == 0o600 && refuses())

        // Block the main queue until a request has expired, like a modal picker.
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            precondition(exchange(path, "{}\n") == "{\"error\":\"busy\"}\n")
            done.signal()
        }
        precondition(done.wait(timeout: .now() + .seconds(5)) == .success)
        let abandoned = connectClient(path)
        precondition(send(abandoned, "{}\n", 3, 0) == 3)
        close(abandoned)
        await Task.detached {
            let invalid = "{\"error\":\"invalid\"}\n"
            precondition(exchange(path, "{}\n{}\n") == invalid)
            precondition(exchange(path, String(repeating: "x", count: 4096)) == invalid)
            precondition(exchange(path, "{}") == invalid)
            precondition(exchange(path, "{\"action\":\"list\"}\n") == "{\"action\":\"list\"}\n")
        }.value
        withExtendedLifetime(server) { precondition(calls == 1) }
        print("PASS · private UNIX socket, stale endpoint, live listener, deadlines, disconnects and framing")
    }
}
