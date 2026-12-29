import Foundation
import Observation

// Spins taken with this device that haven't been sent yet (build 17): kept in the app's own files, so one taken out in a yard
// with no signal isn't lost, and sent one at a time once they can be (spinJobState() in src/lib/spinCapture.ts says what each
// is waiting for). Nothing here is the iPhone's own but its files, so the tests run it as it is.

/// A spin waiting on this device: whose it is, the listing it's of (or the stock number of something not listed yet), its
/// pictures and what they chose, and where sending it is up to.
public struct WaitingSpin: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var user: String
    public var lot: Int64?
    public var title: String?
    public var stock: String?
    public var pictures: Int
    public var reverse: Bool
    public var blur: Bool
    /// When it was taken (seconds since 1970).
    public var takenAt: Double
    /// The spin's on its listing, and only its background's still to blur.
    public var sent: Bool
    /// Refused (and the API's words why), until they try again.
    public var stopped: Bool
    public var why: String?
    /// How many times something went wrong at our end (it's tried again by itself a few times first).
    public var tries: Int
    /// Sent on whatever connection there is, this once ("Send it now").
    public var now: Bool

    public init(id: String = UUID().uuidString.lowercased(), user: String, lot: Int64? = nil, title: String? = nil, stock: String? = nil, reverse: Bool = false,
                blur: Bool = false, takenAt: Double = Date().timeIntervalSince1970) {
        self.id = id; self.user = user; self.lot = lot; self.title = title; self.stock = stock; self.reverse = reverse; self.blur = blur; self.takenAt = takenAt
        pictures = 0; sent = false; stopped = false; tries = 0; now = false
    }

    public var job: SpinJob { SpinJob(lot: lot, stock: stock, sent: sent, stopped: stopped) }
}

/// Where the waiting spins are kept: a folder each, with its pictures in order (00.jpg, 01.jpg…) and what's known of it.
public struct SpinStore: Sendable {
    private static let facts = "spin.json"
    private static let taking = "taking"
    private let dir: URL

    public init(_ dir: URL) { self.dir = dir }

    /// A picture's name, by its place: "07.jpg".
    static func name(_ i: Int) -> String { (i < 10 ? "0" : "") + "\(i).jpg" }

    private func folder(_ spin: WaitingSpin) -> URL { dir.appendingPathComponent(spin.id, isDirectory: true) }

    public func all() -> [WaitingSpin] {
        let folders = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
        return folders.compactMap { f in
            (try? Data(contentsOf: f.appendingPathComponent(Self.facts))).flatMap { try? JSONDecoder().decode(WaitingSpin.self, from: $0) }.flatMap { $0.id == f.lastPathComponent ? $0 : nil }
        }.sorted { $0.takenAt < $1.takenAt }
    }

    /// Its pictures, in order round to the right.
    public func pictures(_ spin: WaitingSpin) -> [URL] { (0..<spin.pictures).map { folder(spin).appendingPathComponent(Self.name($0)) } }

    /// An empty folder for the pictures of the spin being taken now (whatever was left of the last one goes).
    public func taking() throws -> URL {
        taken()
        let folder = dir.appendingPathComponent(Self.taking, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// Nothing's being taken any more.
    public func taken() { try? FileManager.default.removeItem(at: dir.appendingPathComponent(Self.taking)) }

    /// One that's been taken and looked at, kept: `order` is each of its pictures' files, in order (one may be there twice, in a
    /// gap's place). Says no more than that it couldn't when there's no room for it.
    @discardableResult
    public func keep(_ spin: WaitingSpin, order: [URL]) throws -> WaitingSpin {
        let files = FileManager.default
        try files.createDirectory(at: folder(spin), withIntermediateDirectories: true)
        do {
            var used: [URL: URL] = [:]
            for (i, from) in order.enumerated() {
                let to = folder(spin).appendingPathComponent(Self.name(i))
                if let moved = used[from] {
                    try files.copyItem(at: moved, to: to)
                } else {
                    try files.moveItem(at: from, to: to)
                    used[from] = to
                }
            }
            var kept = spin
            kept.pictures = order.count
            try save(kept)
            return kept
        } catch {
            remove(spin)
            throw error
        }
    }

    /// What's known of one, written whole or not at all.
    public func save(_ spin: WaitingSpin) throws {
        try JSONEncoder().encode(spin).write(to: folder(spin).appendingPathComponent(Self.facts), options: .atomic)
    }

    public func remove(_ spin: WaitingSpin) { try? FileManager.default.removeItem(at: folder(spin)) }
}

/// Whether there's a connection, and whether it's one that costs nothing to use (Wi-Fi, but not a phone's hotspot).
public struct Connection: Sendable, Hashable {
    public var online: Bool
    public var wifi: Bool
    public init(online: Bool = true, wifi: Bool = true) { self.online = online; self.wifi = wifi }
}

/// The API, as the queue needs it (a stand-in in the tests).
public protocol SpinPost: Sendable {
    /// Who's logged in, or nil when nobody is.
    func user() async -> String?
    func listings() async throws -> [SpinListing]
    func send(_ lot: Int64, pictures: [URL], reverse: Bool, gone: @escaping @Sendable (Double) -> Void) async throws
    func blur(_ lot: Int64) async throws
}

/// The queue's calls to the API, as whoever's logged in.
public struct APISpinPost: SpinPost {
    private let api: TyrebiterAPI
    public init(_ api: TyrebiterAPI) { self.api = api }

    public func user() async -> String? { await api.auth.current?.member }
    public func listings() async throws -> [SpinListing] { try await api.dealerSpins().listings }
    public func send(_ lot: Int64, pictures: [URL], reverse: Bool, gone: @escaping @Sendable (Double) -> Void) async throws {
        try await api.sendSpin(lot, pictures: try pictures.map { try Data(contentsOf: $0) }, reverse: reverse, gone: gone)
    }
    public func blur(_ lot: Int64) async throws { _ = try await api.blurSpin(lot) }
}

/// Sends the waiting spins, one at a time and the first taken first, and says where each is up to.
@MainActor @Observable
public final class SpinSender {
    /// The one being sent: how much of it has gone, from 0 to 1, or that its background's being blurred.
    public struct Now: Sendable, Hashable {
        public var id: String
        public var gone: Double = 0
        public var isBlurring = false
    }

    /// One that's just gone on its listing: the page says so, and reads its listings again.
    public struct Sent: Sendable, Hashable {
        public var lot: Int64
        public var title: String
        public var at: Int
    }

    /// How a run ended: nothing's left that can go, it's to be tried again soon, or what's left waits for Wi-Fi or a listing.
    public enum End: Sendable { case done, later, wifi, listing }

    static let tries = 4

    /// The member's own spins that haven't been sent (another member's on this device are kept, and not shown).
    public private(set) var waiting: [WaitingSpin] = []
    public private(set) var now: Now?
    public private(set) var sent: Sent?

    /// The business's listings as they were last read, for the stock numbers of what's waiting to be listed.
    private var lots: [SpinListing] = []
    @ObservationIgnored private let store: SpinStore
    @ObservationIgnored private let post: any SpinPost
    @ObservationIgnored private let connection: @MainActor () -> Connection
    /// Whether spins only go on Wi-Fi (this device's own setting).
    @ObservationIgnored private let wifiOnly: @MainActor () -> Bool
    @ObservationIgnored private var busy = false
    @ObservationIgnored private var queue: [CheckedContinuation<Void, Never>] = []

    public init(_ store: SpinStore, post: any SpinPost, connection: @escaping @MainActor () -> Connection, wifiOnly: @escaping @MainActor () -> Bool) {
        self.store = store
        self.post = post
        self.connection = connection
        self.wifiOnly = wifiOnly
    }

    /// Reads what's kept on the device again (as the app opens, or someone logs in).
    public func look() async {
        let user = await post.user(), store = store
        let kept = user == nil ? [] : await Task.detached { store.all() }.value
        waiting = kept.filter { $0.user == user }
    }

    /// The page's just read the business's listings.
    public func know(_ listings: [SpinListing]) { lots = listings }

    /// What one's waiting for, and the listing it's for once there is one.
    public func state(_ spin: WaitingSpin) -> (state: SpinJob.State, lot: Int64?) {
        let c = connection()
        return spin.job.state(SpinJob.Around(online: c.online, wifi: c.wifi, wifiOnly: wifiOnly() && !spin.now, lots: lots.map { SpinJob.Lot(id: $0.id, stock: $0.stockRef) }))
    }

    /// One taken and looked at: kept on the device until it's sent. An earlier one of the same thing that hasn't gone yet makes
    /// way for it (one on its way goes first, and this one after it).
    public func add(_ spin: WaitingSpin, order: [URL]) async throws {
        let store = store, going = now?.id
        try await Task.detached {
            let before = store.all().filter { $0.user == spin.user && $0.lot == spin.lot && $0.stock == spin.stock && $0.id != going }
            try store.keep(spin, order: order)
            before.forEach(store.remove)
        }.value
        await look()
    }

    private func change(_ spin: WaitingSpin) async {
        try? store.save(spin)
        await look()
    }

    /// Tried again after it was refused, or sent now whatever the connection.
    public func again(_ spin: WaitingSpin) async {
        var spin = spin
        spin.stopped = false; spin.why = nil; spin.now = true
        await change(spin)
    }

    /// Taken off this device: deleted before it's sent, or its spin left with its background as it is.
    public func remove(_ spin: WaitingSpin) async {
        store.remove(spin)
        await look()
    }

    /// The first of what's waiting that can go now, but those that have just been refused.
    private func next(but refused: Set<String>) -> (spin: WaitingSpin, state: SpinJob.State, lot: Int64)? {
        for spin in waiting where !refused.contains(spin.id) {
            let (state, lot) = state(spin)
            if let lot, state == .send || state == .blur { return (spin, state, lot) }
        }
        return nil
    }

    /// Sends everything that can go now. Only one run at a time: another waits its turn, and finds what's left.
    @discardableResult
    public func run() async -> End {
        while busy { await withCheckedContinuation { queue.append($0) } }
        busy = true
        defer {
            busy = false
            if !queue.isEmpty { queue.removeFirst().resume() }
        }
        await look()
        // something that wasn't listed when it was taken may be now; whatever can go without knowing still does
        if waiting.contains(where: { $0.lot == nil }), connection().online, let read = try? await post.listings() { lots = read }
        var refused: Set<String> = []
        while let (spin, state, lot) = next(but: refused) {
            do {
                if state == .send { try await send(spin, lot) } else { try await blur(spin, lot) }
                now = nil
            } catch {
                now = nil
                let e = error as? APIFailure ?? .offline
                var kept = waiting.first { $0.id == spin.id } ?? spin
                if e.isOffline { return .later }
                // logged out: it waits for them to log in again
                if e.isSignedOut { return .done }
                // our end, and only for now most likely
                if e.status >= 500, !kept.sent, kept.tries < Self.tries {
                    kept.tries += 1
                    await change(kept)
                    return .later
                }
                // stopped until they try again, with the API's words why
                refused.insert(spin.id)
                kept.stopped = true; kept.why = e.message; kept.now = false; kept.tries = 0
                await change(kept)
            }
        }
        let left = waiting.map { state($0).state }
        return left.contains(.offline) ? .later : left.contains(.wifi) ? .wifi : left.contains(.listing) ? .listing : .done
    }

    private func send(_ spin: WaitingSpin, _ lot: Int64) async throws {
        let pictures = store.pictures(spin)
        // its pictures have gone from the device: there's nothing to send
        guard !pictures.isEmpty, pictures.allSatisfy({ FileManager.default.fileExists(atPath: $0.path) }) else { return await remove(spin) }
        let id = spin.id
        now = Now(id: id)
        try await post.send(lot, pictures: pictures, reverse: spin.reverse) { [weak self] gone in
            Task { @MainActor [weak self] in if self?.now?.id == id, self?.now?.isBlurring == false { self?.now?.gone = gone } }
        }
        // it's on its listing: said so here whatever happens next, so it's never sent twice
        var rest = spin
        rest.lot = lot; rest.sent = true; rest.stopped = false; rest.why = nil
        if spin.blur { await change(rest) } else { await remove(spin) }
        done(spin, lot)
        if spin.blur { try await blur(rest, lot) }
    }

    private func blur(_ spin: WaitingSpin, _ lot: Int64) async throws {
        now = Now(id: spin.id, gone: 1, isBlurring: true)
        try await post.blur(lot)
        await remove(spin)
        done(spin, lot)
    }

    private func done(_ spin: WaitingSpin, _ lot: Int64) {
        sent = Sent(lot: lot, title: spin.title ?? lots.first { $0.id == lot }?.title ?? spin.stock ?? "", at: (sent?.at ?? 0) + 1)
    }
}
