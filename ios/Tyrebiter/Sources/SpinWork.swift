import Foundation
import Network
import Observation
import TyrebiterKit
import UIKit

/// The 360° spins taken with this device that haven't been sent (build 17), and sending them: while the app's open, and for the
/// little longer iOS gives it once it's put away, as soon as there's a connection (or Wi-Fi, if that's what they choose). The
/// spins and which goes next are the kit's `SpinSender`; the camera is SpinCameraView.swift.
@MainActor
@Observable
final class SpinWork {
    /// The device, as sending goes by it: its connection, and whether spins only go on Wi-Fi.
    @MainActor
    @Observable
    final class Device {
        var connection = Connection()
        var wifiOnly = false
    }

    private static let key = "tb-spins-wifi"

    let sender: SpinSender
    let device = Device()
    /// The business's listings as they were last read: its own page and each listing's go by the same ones.
    private(set) var page: DealerSpins?
    /// Whose they are.
    @ObservationIgnored private var whose: String?
    @ObservationIgnored let store: SpinStore
    @ObservationIgnored private let api: TyrebiterAPI
    @ObservationIgnored private let kept: UserDefaults?
    @ObservationIgnored private let monitor = NWPathMonitor()
    @ObservationIgnored private var watching = false
    @ObservationIgnored private var sending: Task<Void, Never>?
    @ObservationIgnored private var later: Task<Void, Never>?
    /// Something's changed since the run that's going started: another comes after it.
    @ObservationIgnored private var more = false
    /// The seconds before it's tried again by itself: twice as long each time.
    @ObservationIgnored private var pause = 30.0
    @ObservationIgnored private var ticket = UIBackgroundTaskIdentifier.invalid

    /// `folder`: where they're kept, the app's own files and never its caches (they aren't anywhere else until they've been
    /// sent). `kept`: this device's choice of Wi-Fi only (none in a picture).
    init(api: TyrebiterAPI, folder: URL = SpinWork.own, kept: UserDefaults? = .standard) {
        store = SpinStore(folder)
        self.api = api
        self.kept = kept
        let device = device
        device.wifiOnly = kept?.bool(forKey: Self.key) ?? false
        sender = SpinSender(store, post: APISpinPost(api), connection: { device.connection }, wifiOnly: { device.wifiOnly })
    }

    /// The app's own folder for them, kept out of iCloud and a computer's backups.
    static var own: URL {
        var folder = URL.applicationSupportDirectory.appendingPathComponent("spins", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var here = URLResourceValues()
        here.isExcludedFromBackup = true
        try? folder.setResourceValues(here)
        return folder
    }

    /// Follows the connection as it comes and goes, for as long as the app runs.
    func watch() {
        guard !watching else { return }
        watching = true
        Self.hear(monitor) { [weak self] now in Task { @MainActor [weak self] in self?.changed(now) } }
    }

    /// The system says so on a queue of its own.
    private nonisolated static func hear(_ monitor: NWPathMonitor, _ tell: @escaping @Sendable (Connection) -> Void) {
        monitor.pathUpdateHandler = { path in tell(Connection(online: path.status == .satisfied, wifi: path.status == .satisfied && !path.isExpensive)) }
        monitor.start(queue: DispatchQueue(label: "au.com.tyrebiter.app.connection"))
    }

    private func changed(_ now: Connection) {
        guard now != device.connection else { return }
        device.connection = now
        if now.online, !sender.waiting.isEmpty { send() }
    }

    /// Spins only go on Wi-Fi, on this device (they're 5 to 10 MB each).
    func only(onWifi on: Bool) {
        device.wifiOnly = on
        kept?.set(on, forKey: Self.key)
        send()
    }

    /// The business's listings, read again.
    func read() async throws {
        let now = try await api.dealerSpins()
        page = now
        sender.know(now.listings)
    }

    /// One that's been taken and looked at, kept on this device and on its way. Throws when there's no room for it.
    func keep(_ of: SpinOf, _ taken: SpinTaken) async throws {
        guard let user = await api.auth.current?.member else { throw CancellationError() }
        try await sender.add(WaitingSpin(user: user, lot: of.lot, title: of.lot == nil ? nil : of.title, stock: of.stock, reverse: taken.reverse, blur: taken.blur), order: taken.pictures)
        send()
    }

    /// The app's open, or someone's logged in or out: what's waiting on this device, on its way.
    func wake() async {
        let user = await api.auth.current?.member
        if user != whose { page = nil }
        whose = user
        await sender.look()
        if sender.waiting.contains(where: { !$0.stopped }) { send() }
    }

    /// Sends what's waiting that can go now; one that's on its way finishes first.
    func send() {
        more = true
        later?.cancel()
        guard sending == nil else { return }
        // the little longer iOS gives the app once it's put away, to finish the one that's on its way
        ticket = UIApplication.shared.beginBackgroundTask(withName: "spins") { [weak self] in self?.letGo() }
        sending = Task { await self.run() }
    }

    private func run() async {
        var end = SpinSender.End.done
        while more {
            more = false
            end = await sender.run()
        }
        sending = nil
        letGo()
        switch end {
        case .later:
            again(in: pause)
            pause = min(pause * 2, 600)
        // whether something's been listed that a spin's waiting for
        case .listing: again(in: 3600)
        case .wifi, .done: pause = 30
        }
    }

    private func letGo() {
        guard ticket != .invalid else { return }
        UIApplication.shared.endBackgroundTask(ticket)
        ticket = .invalid
    }

    private func again(in seconds: Double) {
        later?.cancel()
        later = Task {
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { send() }
        }
    }

    /// One that was refused, tried again; or sent now, whatever the connection.
    func again(_ spin: WaitingSpin) async {
        await sender.again(spin)
        send()
    }
}
