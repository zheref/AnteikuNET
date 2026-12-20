import AppKit
import EventKit

@MainActor
final class CalendarPicker: NSObject {
    private final class ListView: NSView {
        override var isFlipped: Bool { true }
    }

    let alert = NSAlert()
    private var choices: [(id: String, button: NSButton)] = []
    var selectedIDs: [String] {
        choices.compactMap { $0.button.state == .on ? $0.id : nil }
    }

    init(rows: [(id: String, label: String)], selected: [String], spanish: Bool) {
        super.init()
        func t(_ en: String, _ es: String) -> String { spanish ? es : en }
        alert.messageText = t("Choose calendars to share with Kazoku", "Elige los calendarios que quieres compartir con Kazoku")
        alert.informativeText = t(
            "Signed-in family will see all event titles and times for the next 90 days, including private events. Home network visitors see only the count. After logout the last copy may remain visible for up to 48 hours. Use Stop sharing to remove it.",
            "La familia que inicie sesión verá todos los títulos y horarios de los próximos 90 días, incluidos los eventos privados. Las visitas de la red local solo verán la cantidad. Al cerrar sesión, la última copia puede seguir visible hasta 48 horas. Usa Dejar de compartir para borrarla.")
        alert.addButton(withTitle: t("Share", "Compartir"))
        alert.addButton(withTitle: t("Cancel", "Cancelar")).keyEquivalent = "\u{1b}"
        let saved = Set(selected)
        if rows.isEmpty {
            alert.informativeText += t("\n\nNo calendars available. Check your accounts in Calendar.",
                                       "\n\nNo hay calendarios disponibles. Revisa tus cuentas en Calendario.")
        } else if !saved.isSubset(of: rows.map(\.id)) {
            alert.informativeText += t("\n\nSome saved calendars are unavailable. Sharing replaces your selection with the checked calendars.",
                                       "\n\nFaltan calendarios guardados. Al compartir, solo se guardarán los que marques.")
        }

        let list = ListView()
        let width: CGFloat = 360
        var y: CGFloat = 6
        for row in rows {
            let button = NSButton(checkboxWithTitle: row.label, target: self, action: #selector(selectionChanged))
            button.state = saved.contains(row.id) ? .on : .off
            button.cell?.wraps = true
            button.cell?.lineBreakMode = .byWordWrapping
            let bounds = NSRect(x: 8, y: y, width: width - 16, height: .greatestFiniteMagnitude)
            let height = max(24, ceil(button.cell?.cellSize(forBounds: bounds).height ?? 24))
            button.frame = NSRect(x: bounds.minX, y: y, width: bounds.width, height: height)
            list.addSubview(button)
            choices.append((row.id, button))
            y += height + 4
        }
        if !rows.isEmpty {
            list.frame = NSRect(x: 0, y: 0, width: width, height: y + 2)
            let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: width + 18, height: min(240, list.frame.height)))
            scroll.hasVerticalScroller = true
            scroll.autohidesScrollers = true
            scroll.documentView = list
            alert.accessoryView = scroll
        }
        selectionChanged()
    }

    @objc private func selectionChanged() {
        alert.buttons[0].isEnabled = !selectedIDs.isEmpty
    }
}

// Read only selected calendars in the logged-in Mac user's session. No network or calendar writes.
@MainActor
final class CalendarAgent: NSObject, NSApplicationDelegate {
    private let store = EKEventStore()
    private let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let defaults = UserDefaults.standard
    private let snapshot = SnapshotFile(url: FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/AnteikuNET/kazoku/calendar.json"))
    private var selection: [String] { CalendarSelection.load(from: defaults) }
    private var authorized: Bool { EKEventStore.authorizationStatus(for: .event) == .fullAccess }
    private var launch = CalendarLaunch()
    private var socket: CalendarSocket?
    private let control = CalendarControl()
    private var synced = false
    private var cleanupPending = false
    private var timer: Timer?
    private var note = ""
    private var spanish: Bool { Locale.preferredLanguages.first?.hasPrefix("es") == true }
    private func t(_ en: String, _ es: String) -> String { spanish ? es : en }

    func application(_ application: NSApplication, open urls: [URL]) {
        if launch.open(urls) { choose() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let showChooser = launch.finishLaunching()
        guard !launch.rejected else {
            NSApp.terminate(nil)
            return
        }
        status.button?.title = "☕ Kazoku"
        do {
            socket = try CalendarSocket(snapshot: snapshot) { [weak self] data in
                guard let self, !self.launch.choosing else { return CalendarControl.error("busy") }
                return self.control.respond(data, read: self.state, apply: self.apply)
            }
        } catch let error as POSIXError where error.code == .EBUSY || error.code == .EADDRINUSE {
            // Another copy owns publication. Don't overwrite or clear its files.
            launch.rejectDuplicate()
            NSApp.terminate(nil)
            return
        } catch {
            socket = nil // Keep native controls available when the web picker is unavailable.
        }
        if launch.canSync {
            update()
            // Normal login never blocks the phone picker on a native modal.
            let permission = EKEventStore.authorizationStatus(for: .event)
            if permission == .notDetermined || permission == .writeOnly {
                store.requestFullAccessToEvents { _, _ in
                    Task { @MainActor in self.update() }
                }
            }
        } else {
            note = t("Sharing paused · choose calendars and click Share",
                     "En pausa · elige calendarios y pulsa Compartir")
            clear()
            menu()
        }
        if showChooser { choose() }
        timer = Timer.scheduledTimer(timeInterval: 60, target: self, selector: #selector(update), userInfo: nil, repeats: true)
        NotificationCenter.default.addObserver(self, selector: #selector(changed),
            name: .EKEventStoreChanged, object: store)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(changed),
            name: NSWorkspace.didWakeNotification, object: nil)
    }

    @objc private func changed(_ notification: Notification) {
        Task { @MainActor in self.update() }
    }
    private func menu() {
        let menu = NSMenu()
        menu.addItem(withTitle: note, action: nil, keyEquivalent: "")
        if socket == nil {
            menu.addItem(withTitle: t("Dashboard picker unavailable", "Selector web no disponible"),
                         action: nil, keyEquivalent: "")
        }
        for (label, action) in [
            (t("Choose calendars…", "Elegir calendarios…"), #selector(choose)),
            (t("Sync now", "Sincronizar ahora"), #selector(update)),
            (t("Stop sharing", "Dejar de compartir"), #selector(stop)),
            (t("Quit", "Salir"), #selector(quit))
        ] {
            if action == #selector(update) && !launch.canSync { continue }
            menu.addItem(withTitle: label, action: action, keyEquivalent: "").target = self
        }
        status.menu = menu
    }

    @objc private func choose() {
        NSApp.activate(ignoringOtherApps: true)
        guard launch.beginChoosing() else { return }
        if authorized {
            showPicker()
        } else {
            store.requestFullAccessToEvents { _, _ in
                Task { @MainActor in self.showPicker() }
            }
        }
    }

    private func showPicker() {
        defer { launch.endChoosing() }
        guard authorized else {
            clear()
            let alert = NSAlert()
            alert.messageText = t("Calendar access is off", "Acceso desactivado")
            alert.informativeText = t("Allow Full Access in System Settings → Privacy & Security → Calendars.",
                "Permite el acceso completo en Configuración del Sistema → Privacidad y seguridad → Calendarios.")
            alert.runModal()
            return
        }
        let rows = calendarRows().map { (id: $0.id, label: $0.label) }
        let picker = CalendarPicker(rows: rows, selected: selection, spanish: spanish)
        guard picker.alert.runModal() == .alertFirstButtonReturn, !picker.selectedIDs.isEmpty else { return }
        _ = share(picker.selectedIDs, warn: true)
    }

    private func calendarRows() -> [CalendarRow] {
        store.calendars(for: .event).map {
            let account = $0.source?.title ?? t("Unknown account", "Cuenta desconocida")
            return CalendarRow(id: $0.calendarIdentifier, label: account + " · " + $0.title)
        }.sorted { $0.label == $1.label ? $0.id < $1.id : $0.label < $1.label }
    }

    private func state() -> (CalendarCatalog, Bool) {
        let allowed = authorized
        if !allowed { clear() }
        let catalog = CalendarCatalog(rows: allowed ? calendarRows() : [], selection: selection,
                                      authorized: allowed, enabled: launch.canSync, cleanupPending: cleanupPending)
        return (catalog, synced)
    }

    private func apply(_ ids: [String]) -> Bool {
        if ids.isEmpty { return stopSharing(warn: false) }
        guard authorized, launch.beginChoosing() else { return false }
        defer { launch.endChoosing() }
        return share(ids, warn: false)
    }

    private func share(_ ids: [String], warn: Bool) -> Bool {
        // Invalidate the old selection before committing a change. A partial
        // cleanup must never cause a later refresh to republish the old set.
        if selection != ids && !clear() {
            CalendarSelection.clear(from: defaults)
            menu()
            if warn { warnCleanup() }
            return false
        }
        CalendarSelection.save(ids, to: defaults)
        launch.confirmShare()
        update()
        return true
    }

    @discardableResult
    private func clear() -> Bool {
        synced = false
        do {
            try snapshot.clear()
            cleanupPending = false
            return true
        } catch {
            cleanupPending = true
            note = t("Could not remove calendar copy · retry Stop sharing",
                     "No se pudo borrar la copia · vuelve a elegir Dejar de compartir")
            return false
        }
    }
    private func warnCleanup() {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = t("Could not remove the local calendar copy", "No se pudo borrar la copia local del calendario")
        alert.informativeText = t("Signed-in family may still see events for up to 48 hours. Try Stop sharing again.",
            "La familia podría seguir viendo los eventos hasta 48 horas. Vuelve a elegir Dejar de compartir.")
        alert.runModal()
    }
    @objc private func stop() { _ = stopSharing(warn: true) }
    private func stopSharing(warn: Bool) -> Bool {
        note = t("Sharing off · choose calendars", "Sin compartir · elige calendarios")
        let removed = clear()
        CalendarSelection.clear(from: defaults)
        menu()
        if !removed && warn { warnCleanup() }
        return removed
    }
    @objc private func quit() {
        launch.quit()
        NSApp.terminate(nil)
    }
    func applicationWillTerminate(_ notification: Notification) {
        socket = nil
        guard !launch.rejected else { return }
        if !launch.keepOnTermination(synced: synced, authorized: authorized, selection: selection) {
            if !clear() { warnCleanup() }
        }
    }

    @objc private func update() {
        // All refresh paths, including wake and EventKit notifications, must respect a paused launch.
        guard launch.canSync else { return }
        defer { menu() }
        let ids = selection
        guard !ids.isEmpty, authorized else {
            note = t("Sharing off · choose calendars", "Sin compartir · elige calendarios")
            clear()
            return
        }
        let calendars = CalendarSelection.resolve(ids) { store.calendar(withIdentifier: $0) }
            .filter { $0.allowedEntityTypes.contains(.event) }
        // Never pass an empty calendar list to EventKit. It could return every event.
        guard !calendars.isEmpty else {
            note = t("Sharing off · selected calendars unavailable", "Sin compartir · calendarios no disponibles")
            clear()
            return
        }
        let now = Date()
        guard let end = Calendar.current.date(byAdding: .day, value: 90, to: now) else {
            note = t("Sync failed", "Error de sincronización")
            clear()
            return
        }
        let predicate = store.predicateForEvents(withStart: now, end: end, calendars: calendars)
        let entries = store.events(matching: predicate).compactMap { event -> Entry? in
            Entry(title: event.title, start: event.startDate, end: event.endDate, allDay: event.isAllDay,
                  cancelled: event.status == .canceled, now: now, until: end)
        }.sorted { $0.start < $1.start }
        guard authorized, selection == ids else {
            clear()
            return
        }
        do {
            try snapshot.write(entries, now: now)
            cleanupPending = false
            synced = true
            note = t("Synced", "Sincronizado") + " · " + now.formatted(date: .omitted, time: .shortened)
            if calendars.count < ids.count {
                note += " · \(calendars.count)/\(ids.count)" + t(" calendars available", " calendarios disponibles")
            }
        } catch {
            note = t("Sync failed", "Error de sincronización")
            clear()
        }
    }
}

@main
struct KazokuMain {
    @MainActor static func main() {
        umask(0o077)
        let app = NSApplication.shared
        let agent = CalendarAgent()
        app.setActivationPolicy(.accessory)
        app.delegate = agent
        withExtendedLifetime(agent) { app.run() }
    }
}
