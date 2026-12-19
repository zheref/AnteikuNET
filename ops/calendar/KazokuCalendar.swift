import AppKit
import EventKit

// Read one selected calendar in the logged-in Mac user's session. No network or calendar writes.
@MainActor
final class CalendarAgent: NSObject, NSApplicationDelegate {
    private let store = EKEventStore()
    private let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let defaults = UserDefaults.standard
    private let snapshot = SnapshotFile(url: FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/AnteikuNET/kazoku/calendar.json"))
    private var choice: String? { defaults.string(forKey: "calendar") }
    private var authorized: Bool { EKEventStore.authorizationStatus(for: .event) == .fullAccess }
    private var timer: Timer?
    private var note = "Choose a calendar to share"
    private var spanish: Bool { Locale.preferredLanguages.first?.hasPrefix("es") == true }
    private func t(_ en: String, _ es: String) -> String { spanish ? es : en }

    func applicationDidFinishLaunching(_ notification: Notification) {
        status.button?.title = "☕ Kazoku"
        update()
        if choice == nil || !authorized { choose() }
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
            (t("Choose calendar…", "Elegir calendario…"), #selector(choose)),
            (t("Sync now", "Sincronizar ahora"), #selector(update)),
            (t("Stop sharing", "Dejar de compartir"), #selector(stop)),
            (t("Quit", "Salir"), #selector(quit))
        ] {
            menu.addItem(withTitle: label, action: action, keyEquivalent: "").target = self
        }
        status.menu = menu
    }

    @objc private func choose() {
        NSApp.activate(ignoringOtherApps: true)
        if !authorized {
            store.requestFullAccessToEvents { granted, _ in
                Task { @MainActor in
                    if granted { self.choose() }
                    else {
                        let alert = NSAlert()
                        alert.messageText = self.t("Calendar access is off", "Acceso desactivado")
                        alert.informativeText = self.t("Allow Full Access in System Settings → Privacy & Security → Calendars.",
                            "Permite el acceso completo en Configuración del Sistema → Privacidad y seguridad → Calendarios.")
                        alert.runModal()
                    }
                }
            }
            return
        }
        let calendars = store.calendars(for: .event)
        let picker = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 320, height: 30))
        picker.addItem(withTitle: t("Choose one…", "Elige uno…"))
        for calendar in calendars {
            picker.menu?.addItem(withTitle: calendar.source.title + " · " + calendar.title, action: nil, keyEquivalent: "")
        }
        let alert = NSAlert()
        alert.messageText = t("Share a calendar with Kazoku?", "¿Compartir un calendario con Kazoku?")
        alert.informativeText = t("Signed-in family will see ALL event titles and times for the next 90 days, including private events. Home network visitors see the count only. Choose a separate calendar to limit sharing.",
            "La familia verá TODOS los títulos y horarios de los próximos 90 días, incluidos los eventos privados. Las visitas solo verán la cantidad. Elige otro calendario para limitar lo compartido.")
        alert.accessoryView = picker
        alert.addButton(withTitle: t("Share", "Compartir"))
        alert.addButton(withTitle: t("Cancel", "Cancelar"))
        if alert.runModal() == .alertFirstButtonReturn && picker.indexOfSelectedItem > 0 {
            defaults.set(calendars[picker.indexOfSelectedItem - 1].calendarIdentifier, forKey: "calendar")
            update()
        }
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
        defaults.removeObject(forKey: "calendar")
        note = t("Sharing off · choose a calendar", "Sin compartir · elige un calendario")
        clear(warn: true)
        menu()
    }
    @objc private func quit() { NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) { clear(warn: true) }

    @objc private func update() {
        defer { menu() }
        guard let id = choice, authorized, let calendar = store.calendar(withIdentifier: id) else {
            note = t("Sharing off · choose a calendar", "Sin compartir · elige un calendario")
            clear()
            return
        }
        let now = Date()
        guard let end = Calendar.current.date(byAdding: .day, value: 90, to: now) else { return }
        let predicate = store.predicateForEvents(withStart: now, end: end, calendars: [calendar])
        let entries = store.events(matching: predicate).compactMap { event -> Entry? in
            Entry(title: event.title, start: event.startDate, end: event.endDate, allDay: event.isAllDay,
                  cancelled: event.status == .canceled, now: now, until: end)
        }
        do {
            try snapshot.write(entries, now: now)
            note = t("Synced", "Sincronizado") + " · " + now.formatted(date: .omitted, time: .shortened)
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
