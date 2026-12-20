import AppKit
import EventKit

struct CalendarLaunch {
    private enum Phase { case starting, rejected, paused, ready }
    private var phase = Phase.starting
    private var choosing = false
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

    mutating func finishLaunching(needsPicker: Bool) -> Bool {
        guard phase == .starting else { return false }
        if let requested = initialRequest {
            phase = requested ? .paused : .rejected
            return requested
        }
        phase = .ready
        return needsPicker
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
}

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
            "Signed-in family will see all event titles and times for the next 90 days, including private events. Home network visitors see only the count.",
            "La familia que inicie sesión verá todos los títulos y horarios de los próximos 90 días, incluidos los eventos privados. Las visitas de la red local solo verán la cantidad.")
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
    private var timer: Timer?
    private var note = ""
    private var spanish: Bool { Locale.preferredLanguages.first?.hasPrefix("es") == true }
    private func t(_ en: String, _ es: String) -> String { spanish ? es : en }

    func application(_ application: NSApplication, open urls: [URL]) {
        if launch.open(urls) { choose() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let showChooser = launch.finishLaunching(needsPicker: selection.isEmpty || !authorized)
        guard !launch.rejected else {
            NSApp.terminate(nil)
            return
        }
        status.button?.title = "☕ Kazoku"
        if launch.canSync {
            update()
        } else {
            note = t("Sharing paused · choose calendars and click Share",
                     "En pausa · elige calendarios y pulsa Compartir")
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
            let alert = NSAlert()
            alert.messageText = t("Calendar access is off", "Acceso desactivado")
            alert.informativeText = t("Allow Full Access in System Settings → Privacy & Security → Calendars.",
                "Permite el acceso completo en Configuración del Sistema → Privacidad y seguridad → Calendarios.")
            alert.runModal()
            return
        }
        let rows = store.calendars(for: .event).map {
            let account = $0.source?.title ?? t("Unknown account", "Cuenta desconocida")
            return (id: $0.calendarIdentifier, label: account + " · " + $0.title)
        }
        let picker = CalendarPicker(rows: rows, selected: selection, spanish: spanish)
        guard picker.alert.runModal() == .alertFirstButtonReturn, !picker.selectedIDs.isEmpty else { return }
        CalendarSelection.save(picker.selectedIDs, to: defaults)
        launch.confirmShare()
        update()
    }

    private func clear(warn: Bool = false) {
        do {
            try snapshot.clear()
        } catch {
            note = t("Could not remove calendar copy · visible for up to 5 min",
                     "No se pudo borrar la copia · visible hasta 5 min")
            if warn {
                let alert = NSAlert()
                alert.alertStyle = .warning
                alert.messageText = t("Could not remove the local calendar copy", "No se pudo borrar la copia local del calendario")
                alert.informativeText = t("Signed-in family may still see events for up to five minutes. Try Stop sharing again.",
                    "La familia podría seguir viendo los eventos hasta cinco minutos. Vuelve a elegir Dejar de compartir.")
                alert.runModal()
            }
        }
    }
    @objc private func stop() {
        CalendarSelection.clear(from: defaults)
        note = t("Sharing off · choose calendars", "Sin compartir · elige calendarios")
        clear(warn: true)
        menu()
    }
    @objc private func quit() { NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) {
        if !launch.rejected { clear(warn: true) }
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
        do {
            try snapshot.write(entries, now: now)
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
