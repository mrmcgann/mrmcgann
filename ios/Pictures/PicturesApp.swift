import SwiftUI
import TyrebiterKit
import UIKit

/// An app of its own, never shipped, that opens the iPhone app's main screens on a simulator and photographs each one:
/// to look at them in both looks, and to know that each one opens without stopping the app. It's made from the app's own
/// sources, with the API's saved answers (tests/fixtures/api) in place of the network, a fixed clock, and someone signed
/// in or nobody. `ios/Pictures/draw.sh` runs it (on a Mac), and the workflow "iPhone pictures" runs that on GitHub's.
@main
struct PicturesApp: App {
    var body: some Scene {
        WindowGroup {
            Palette.bg.ignoresSafeArea().accessibilityHidden(true).task {
                if let n = Easel.showing { await Easel.show(n) } else { await Easel.drawAll() }
            }
        }
    }
}

/// Opens each picture's screen in a window of its own and photographs it. It says what it's drawing as it goes, so when
/// a screen stops the app the script knows which one, and carries on from the next.
@MainActor
enum Easel {
    private static let told = ProcessInfo.processInfo.environment
    /// Looking for words that are cut short or broken in two (`WordFinder`): the whole way down every screen, and only where there are any is photographed.
    static let words = told["TYREBITER_WORDS"] == "1"
    /// The most of a screen that's gone down, and photographed.
    private static let pages = words ? 120 : 5
    /// Drawn in a window of this size, in place of the whole screen ("834x1194": a smaller iPad held upright, or a window on a
    /// bigger one).
    private static let size: CGSize? = told["TYREBITER_SIZE"].flatMap { said in
        let sides = said.split(separator: "x").compactMap { Double($0) }
        return sides.count == 2 ? CGSize(width: sides[0], height: sides[1]) : nil
    }
    /// Only the pictures whose names start with one of these ("Listing|Discover"); every one when none are named.
    private static let only = (told["TYREBITER_ONLY"] ?? "").split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }

    /// Just this one, left up: `ios/Audit` goes over it (and says where to write that it's there).
    static let showing = told["TYREBITER_SHOW"].flatMap { Int($0) }
    private static var up: UIWindow?

    static func show(_ n: Int) async {
        func note(_ words: String) { try? words.write(toFile: told["TYREBITER_NOTE"] ?? "", atomically: true, encoding: .utf8) }
        guard n < ScreenPicture.all.count else { return note("the end") }
        let picture = ScreenPicture.all[n]
        if !only.isEmpty && !only.contains(where: { picture.name.hasPrefix($0) }) { return note("not this one") }
        URLProtocol.registerClass(SavedPhotos.self)
        do {
            up = try await open(picture)
            note(picture.name)
        } catch {
            say("failed \(n) \(picture.name): \(error)")
        }
    }

    static func drawAll() async {
        guard let folder = told["TYREBITER_PICTURES"].map({ URL(fileURLWithPath: $0, isDirectory: true) }) else {
            say("where to put them? set TYREBITER_PICTURES")
            exit(2)
        }
        URLProtocol.registerClass(SavedPhotos.self)
        let from = ProcessInfo.processInfo.arguments.dropFirst().compactMap { Int($0) }.first ?? 0
        for n in from..<max(from, ScreenPicture.all.count) {
            let picture = ScreenPicture.all[n]
            if !only.isEmpty && !only.contains(where: { picture.name.hasPrefix($0) }) { continue }
            say("drawing \(n) \(picture.name)")
            // one that never finishes doesn't hold up the rest (a slow Mac's first can take a minute)
            let long = words ? 8 : 3
            let bell = Task.detached {
                try? await Task.sleep(for: .seconds(long * 60))
                if Task.isCancelled { return }
                FileHandle.standardOutput.write(Data("gave up after \(long) minutes\n".utf8))
                exit(3)
            }
            do {
                try await draw(picture, into: folder)
            } catch {
                say("failed \(n) \(picture.name): \(error)")
            }
            bell.cancel()
        }
        say("all drawn")
        exit(0)
    }

    private static func say(_ words: String) { FileHandle.standardOutput.write(Data((words + "\n").utf8)) }

    /// A picture's screen, in a window of its own, once its answers are in.
    private static func open(_ picture: ScreenPicture) async throws -> UIWindow {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { throw Trouble.noScreen }
        let room = try await Room(picture)
        let screen = try picture.screen(room)
        let window = UIWindow(windowScene: scene)
        if let size { window.frame = CGRect(origin: .zero, size: size) }
        window.rootViewController = UIHostingController(rootView: room.around(screen))
        window.makeKeyAndVisible()
        // the answers in, and anything that slides in at rest: on a slow Mac, once nothing on it is still spinning
        try await Task.sleep(for: .seconds(2.5))
        var looks = 0
        while spinning(front(window)), looks < 60 {
            looks += 1
            try await Task.sleep(for: .milliseconds(500))
        }
        if looks > 0 { try await Task.sleep(for: .seconds(1.5)) }
        return window
    }

    private static func draw(_ picture: ScreenPicture, into folder: URL) async throws {
        let window = try await open(picture)
        var shots: [UIImage] = []
        var seen = 0
        func look() {
            let shot = photograph(window)
            seen += 1
            if !words || (shots.count < 8 && boxed(shot)) { shots.append(shot) }
        }
        look()
        if let scroller = scroller(in: front(window)) {
            let inset = scroller.adjustedContentInset
            let step = scroller.bounds.height - inset.top - inset.bottom - 60
            func foot() -> CGFloat { scroller.contentSize.height + inset.bottom - scroller.bounds.height }
            while seen < pages, step > 100 {
                // a page that's drawn as it's reached grows on the way down: at what looks like its foot, look again
                if scroller.contentOffset.y >= foot() - 1 { try await Task.sleep(for: .milliseconds(400)) }
                let end = foot()
                guard scroller.contentOffset.y < end - 1 else { break }
                scroller.setContentOffset(CGPoint(x: scroller.contentOffset.x, y: min(scroller.contentOffset.y + step, end)), animated: false)
                try await Task.sleep(for: .milliseconds(words ? 250 : 600))
                look()
            }
            say("  \(Int(scroller.contentSize.height)) tall, stopped at \(Int(scroller.contentOffset.y)) of \(Int(foot())), under \(Int(inset.bottom))")
        }
        let night = window.traitCollection.userInterfaceStyle == .dark
        window.isHidden = true
        window.rootViewController = nil
        if words {
            if shots.isEmpty { return }
            say("  words cut short or broken in two, on \(shots.count) of \(seen) pages down it")
        }
        guard let png = sideBySide(shots).pngData() else { throw Trouble.noPicture }
        try png.write(to: folder.appendingPathComponent(picture.name + (night ? ", at night" : "") + ".png"))
    }

    enum Trouble: Error { case noScreen, noPicture, noShared, badTime(String) }

    /// The screen in front: a sheet's, when one's open.
    private static func front(_ window: UIWindow) -> UIView {
        var top = window.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top?.view ?? window
    }

    /// Whether something on a screen is still on its way: a spinner turning.
    private static func spinning(_ view: UIView) -> Bool {
        if view.isHidden || view.alpha < 0.01 { return false }
        if let spinner = view as? UIActivityIndicatorView { return spinner.isAnimating }
        return view.subviews.contains(where: spinning)
    }

    /// The biggest part of a screen that scrolls down.
    private static func scroller(in view: UIView) -> UIScrollView? {
        var best: UIScrollView?
        var waiting = [view]
        while !waiting.isEmpty {
            let v = waiting.removeFirst()
            if v.isHidden || v.alpha < 0.01 { continue }
            if let s = v as? UIScrollView, s.bounds.width > 200, s.bounds.width * s.bounds.height > (best.map { $0.bounds.width * $0.bounds.height } ?? 0),
               s.contentSize.height + s.adjustedContentInset.top + s.adjustedContentInset.bottom > s.bounds.height + 1 { best = s }
            waiting.append(contentsOf: v.subviews)
        }
        return best
    }

    private static func photograph(_ window: UIWindow) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        return UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
    }

    /// Whether the finder drew a box on a photograph: every third dot across and down is enough to meet one of its lines.
    private static func boxed(_ shot: UIImage) -> Bool {
        guard let image = shot.cgImage, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return false }
        let wide = image.width / 3, tall = image.height / 3
        var dots = [UInt8](repeating: 0, count: wide * tall * 4)
        let drawn = dots.withUnsafeMutableBytes { raw -> Bool in
            guard let context = CGContext(data: raw.baseAddress, width: wide, height: tall, bitsPerComponent: 8, bytesPerRow: wide * 4, space: space,
                                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return false }
            context.interpolationQuality = .none
            context.draw(image, in: CGRect(x: 0, y: 0, width: wide, height: tall))
            return true
        }
        return drawn && stride(from: 0, to: dots.count, by: 4).contains { dots[$0] > 235 && dots[$0 + 1] < 20 && dots[$0 + 2] > 235 }
    }

    /// A long screen's photographs, down its length, left to right.
    private static func sideBySide(_ shots: [UIImage]) -> UIImage {
        guard shots.count > 1, let one = shots.first?.size else { return shots[0] }
        let gap: CGFloat = 16
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        let size = CGSize(width: CGFloat(shots.count) * (one.width + gap) - gap, height: one.height)
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.gray.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            for (n, shot) in shots.enumerated() { shot.draw(at: CGPoint(x: CGFloat(n) * (one.width + gap), y: 0)) }
        }
    }
}

/// What a screen has around it: the saved answers for an API, the clock the picture was taken at, and who's signed in.
@MainActor
struct Room {
    /// The project's own folder on the Mac that built this (a simulator reads the Mac's files).
    nonisolated static let project = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    let app: AppModel
    let nav: Navigator
    let member: MemberSession
    private let comparing: Comparing
    private let deliverTo: DeliverTo
    /// 360° spins taken with this device that haven't been sent, in an empty folder of the picture's own.
    let spins: SpinWork

    init(_ picture: ScreenPicture) async throws {
        guard let file = Bundle.main.url(forResource: "shared", withExtension: "json") else { throw Easel.Trouble.noShared }
        guard let clock = ISO8601DateFormatter().date(from: picture.at) else { throw Easel.Trouble.badTime(picture.at) }
        let shared = try Shared.load(Data(contentsOf: file))
        let site = URL(string: "https://tyrebiter.invalid")!
        let answers = SavedAnswers(folder: Self.project.appendingPathComponent("tests/fixtures/api"), files: SavedAnswers.usual.merging(picture.answers) { $1 })
        let session = picture.member ? Tokens(access: Self.pass, refresh: "saved") : nil
        let api = TyrebiterAPI(site: site, transport: answers, auth: Auth(store: MemoryTokenStore(session)))
        app = AppModel(api: api, shared: shared, site: site, statusPage: ReachLines.statusPage(for: site.absoluteString), now: { clock })
        nav = Navigator()
        nav.site = site
        member = MemberSession(api: api)
        comparing = Comparing(store: nil)
        deliverTo = DeliverTo(store: nil)
        spins = SpinWork(api: api, folder: FileManager.default.temporaryDirectory.appendingPathComponent("spins-\(UUID().uuidString)"), kept: nil)
        await member.start()
    }

    /// What a member's app holds, as far as these screens read it: whose it is.
    static let who = "tia"
    private static let pass = "saved." + Data(#"{"sub":"\#(who)"}"#.utf8).base64EncodedString() + ".saved"

    /// One of the made-up spin's three pictures, by its place of 36: seen from the front, a side and the back.
    nonisolated static func spin(_ n: Int) -> URL { project.appendingPathComponent("tests/fixtures/api/spin-\(["00", "09", "18"][max(0, min(2, n / 12))]).jpg") }

    /// A saved answer, read as the screen reads it.
    func answer(_ name: String) throws -> Data { try Data(contentsOf: Self.project.appendingPathComponent("tests/fixtures/api/\(name)")) }

    @ViewBuilder
    func around(_ screen: AnyView) -> some View {
        let whole = screen.environment(app).environment(nav).environment(member).environment(comparing).environment(deliverTo).environment(spins).tint(Palette.blue)
        if #available(iOS 18.0, *), Easel.words { whole.textRenderer(WordFinder()) } else { whole }
    }
}

/// The API's saved answers in place of the network (tests/fixtures/api: the kit's tests and the Android app read them too).
struct SavedAnswers: Transport {
    let folder: URL
    /// The file each address answers with, or the answer itself ("POST /api/auth/fresh" for something that isn't a read). Any
    /// other isn't in the picture.
    let files: [String: String]

    /// The ones that are the same in every picture.
    static let usual = [
        "/api/home": "home.json", "/api/lots/search": "search.json", "/api/lots/cards": "compare.json",
        "/api/me": "me.json", "/api/watchlist": "watchlist.json", "/api/notifications": "notifications.json",
        "/api/notify-settings": "notify-settings.json", "/api/balance": "balance.json", "/api/cards": "cards.json",
        "/api/purchases": "purchases.json", "/api/recently-viewed": "recently-viewed.json", "/api/suggestions": "suggestions.json",
        "/api/saved-searches": "saved-searches.json", "/api/seller/listings": "seller-listings.json",
        "/api/seller/questions": "seller-questions.json", "/api/stores": "stores.json", "/api/stores/westside-trucks": "store.json",
        "/api/members/wanda_wings": "member.json", "/api/chats": "chats.json", "/api/chats/9": "chat.json", "/api/partners": "partners.json",
        "/api/legal/terms": "legal-terms.json", "/api/legal/help": "help.json",
        "/api/articles": "articles.json", "/api/new-cars": "new-cars.json",
    ]

    func send(_ request: APIRequest) async throws -> (Data, Int) {
        // a picture on a dispute report
        if request.url.path.contains("/pictures/") { return (SavedPhotos.road, 200) }
        guard let answer = files[request.method == "GET" ? request.url.path : "\(request.method) \(request.url.path)"] else { return (Data(#"{"error":"That isn't in this picture."}"#.utf8), 404) }
        if answer.hasPrefix("{") || answer.hasPrefix("[") { return (Data(answer.utf8), 200) }
        return (try Data(contentsOf: folder.appendingPathComponent(answer)), 200)
    }
}

/// A photograph for every address a screen asks for one at: the same made-up road each time, so nothing's fetched. A
/// business's map (migration 166) is one of our own of a town that doesn't exist, in the look it's asked for, and a spin's
/// pictures are of a ute that doesn't.
final class SavedPhotos: URLProtocol, @unchecked Sendable {
    static let road: Data = {
        let size = CGSize(width: 1280, height: 960)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { context in
            let c = context.cgContext
            let colours = [UIColor(red: 0.55, green: 0.72, blue: 0.86, alpha: 1).cgColor, UIColor(red: 0.93, green: 0.90, blue: 0.82, alpha: 1).cgColor]
            if let sky = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colours as CFArray, locations: [0, 1]) {
                c.drawLinearGradient(sky, start: .zero, end: CGPoint(x: 0, y: 560), options: [])
            }
            UIColor(red: 0.62, green: 0.53, blue: 0.36, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 560, width: 1280, height: 400))
            UIColor(red: 0.27, green: 0.28, blue: 0.30, alpha: 1).setFill()
            c.beginPath()
            c.addLines(between: [CGPoint(x: 600, y: 560), CGPoint(x: 680, y: 560), CGPoint(x: 1120, y: 960), CGPoint(x: 160, y: 960)])
            c.fillPath()
        }
        return drawn.jpegData(compressionQuality: 0.8) ?? Data()
    }()

    static func map(_ dark: Bool) -> Data {
        (try? Data(contentsOf: Room.project.appendingPathComponent("tests/fixtures/api/map-\(dark ? "dark" : "light").webp"))) ?? road
    }

    /// An article's pictures: of a ute that doesn't exist.
    private static func article(_ n: Int) -> Data { (try? Data(contentsOf: Room.project.appendingPathComponent("tests/fixtures/api/article-\(n).jpg"))) ?? road }

    private static func photo(_ url: URL) -> Data {
        if url.path.contains("/map/") { return map(url.path.hasSuffix("dark.webp")) }
        if url.path.contains("/articles/") { return article(url.path.contains("/ute-2") ? 2 : 1) }
        if url.path.contains("/spins/"), let n = Int(url.deletingPathExtension().lastPathComponent) { return (try? Data(contentsOf: Room.spin(n))) ?? road }
        return road
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url, let answer = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "image/jpeg"]) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        client?.urlProtocol(self, didReceive: answer, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.photo(url))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
