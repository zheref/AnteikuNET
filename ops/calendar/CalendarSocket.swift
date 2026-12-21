import Foundation
import Darwin

final class CalendarSocket {
    typealias Handler = @MainActor (Data) -> Data
    private let listener: DispatchSourceRead

    static func address(_ path: String) throws -> sockaddr_un {
        var address = sockaddr_un()
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8) + [0]
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else {
            throw POSIXError(.ENAMETOOLONG)
        }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
        return address
    }

    private static func existingSocket(_ path: String) throws -> ino_t? {
        var info = stat()
        if lstat(path, &info) != 0 {
            guard errno == ENOENT else { throw POSIXError(.EACCES) }
            return nil
        }
        guard info.st_mode & S_IFMT == S_IFSOCK, info.st_uid == getuid(),
              info.st_mode & 0o177 == 0 else { throw POSIXError(.EACCES) }
        return info.st_ino
    }

    init(snapshot: SnapshotFile, handle: @escaping Handler) throws {
        try snapshot.ensurePrivateDirectory()
        let directory = snapshot.url.deletingLastPathComponent()
        let path = directory.appendingPathComponent("calendar.sock").path
        var address = try Self.address(path)
        // Serialize bind and listen so a second launch cannot unlink a starting server.
        let lock = open(directory.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard lock >= 0 else { throw POSIXError(.EACCES) }
        defer { close(lock) }
        guard flock(lock, LOCK_EX | LOCK_NB) == 0 else { throw POSIXError(.EBUSY) }

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw POSIXError(.EIO) }
        do {
            try withUnsafePointer(to: &address) {
                try $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { addr in
                    let length = socklen_t(MemoryLayout<sockaddr_un>.size)
                    if let inode = try Self.existingSocket(path) {
                        let probe = socket(AF_UNIX, SOCK_STREAM, 0)
                        guard probe >= 0 else { throw POSIXError(.EIO) }
                        defer { close(probe) }
                        guard fcntl(probe, F_SETFL, O_NONBLOCK) == 0,
                              connect(probe, addr, length) == -1, errno == ECONNREFUSED,
                              try Self.existingSocket(path) == inode, unlink(path) == 0
                        else { throw POSIXError(.EADDRINUSE) }
                    }
                    guard fcntl(fd, F_SETFL, O_NONBLOCK) == 0, bind(fd, addr, length) == 0,
                          chmod(path, 0o600) == 0, listen(fd, 8) == 0 else { throw POSIXError(.EIO) }
                }
            }
        } catch {
            close(fd)
            throw error
        }

        let queue = DispatchQueue(label: "com.anteikunet.kazoku.calendar.socket")
        listener = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        listener.setEventHandler {
            let client = accept(fd, nil, nil)
            guard client >= 0 else { return }
            defer { close(client) }
            Self.serve(client, handle: handle)
        }
        listener.setCancelHandler { close(fd) }
        listener.resume()
    }

    deinit { listener.cancel() }

    private static func ready(_ fd: Int32, _ event: Int32, until deadline: DispatchTime) -> Bool {
        let now = DispatchTime.now().uptimeNanoseconds
        guard now < deadline.uptimeNanoseconds else { return false }
        let remaining = (deadline.uptimeNanoseconds - now) / 1_000_000
        var descriptor = pollfd(fd: fd, events: Int16(event), revents: 0)
        return poll(&descriptor, 1, Int32(remaining)) > 0 && descriptor.revents & Int16(event) != 0
    }

    private static func request(_ fd: Int32) -> Data? {
        let deadline = DispatchTime.now() + .seconds(1)
        var buffer = [UInt8](repeating: 0, count: 4096)
        var data = Data()
        while data.count < buffer.count, ready(fd, POLLIN, until: deadline) {
            let count = recv(fd, &buffer, buffer.count - data.count, 0)
            guard count > 0 else { return nil }
            data.append(contentsOf: buffer.prefix(count))
            if let newline = data.firstIndex(of: 10) {
                return newline + 1 == data.count ? data.dropLast() : nil
            }
        }
        return nil
    }

    // Keep EventKit, preferences and the native chooser serialized on the main
    // thread. Expired work queued behind a modal must never apply after a timeout.
    private final class Reply {
        let lock = NSLock()
        let done = DispatchSemaphore(value: 0)
        var started = false
        var expired = false
        var data = CalendarControl.error("busy")

        func begin(_ fd: Int32) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            // Clients keep their write end open until the reply. Ignore requests
            // abandoned in the listener backlog, or followed by another command.
            var byte: UInt8 = 0
            guard !expired, recv(fd, &byte, 1, MSG_PEEK) == -1, errno == EAGAIN else { return false }
            started = true
            return true
        }
    }

    private static func response(_ fd: Int32, _ data: Data, handle: @escaping Handler) -> Data {
        let reply = Reply()
        DispatchQueue.main.async {
            if reply.begin(fd) { reply.data = handle(data) }
            reply.done.signal()
        }
        if reply.done.wait(timeout: .now() + .seconds(2)) == .success { return reply.data }
        reply.lock.lock()
        defer { reply.lock.unlock() }
        reply.expired = true
        // A slow EventKit call may have saved preferences. Never promise the
        // caller "busy" (no action taken) if the result is unknown.
        return CalendarControl.error(reply.started ? "failed" : "busy")
    }

    private static func serve(_ fd: Int32, handle: @escaping Handler) {
        var one: Int32 = 1
        guard fcntl(fd, F_SETFL, O_NONBLOCK) == 0,
              setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout.size(ofValue: one))) == 0
        else { return }
        var data = request(fd).map { response(fd, $0, handle: handle) } ?? CalendarControl.error("invalid")
        if data.count >= 2_000_000 { data = CalendarControl.error("failed") }
        data.append(10)
        let deadline = DispatchTime.now() + .seconds(1)
        data.withUnsafeBytes { bytes in
            var offset = 0
            while offset < bytes.count, ready(fd, POLLOUT, until: deadline) {
                let count = send(fd, bytes.baseAddress!.advanced(by: offset), bytes.count - offset, 0)
                guard count > 0 else { return }
                offset += count
            }
        }
    }
}
