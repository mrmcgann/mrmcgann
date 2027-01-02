import SwiftUI
import TyrebiterKit
import WidgetKit

/// An app of its own, never shipped, that opens one of the watch app's screens on a simulator, on the API's saved answers
/// (tests/fixtures/api) and a fixed clock: `ios/Watch/Pictures/draw.sh` opens each in turn and photographs it, from the
/// outside, since an app on a watch can't photograph itself. Told which picture, and which screenful of it: a long screen's
/// laid out as tall as it is, and moved up a screen at a time; a list, which only draws what's in front of it, is scrolled.
@main
struct WatchPicturesApp: App {
    private static let told = ProcessInfo.processInfo.arguments.dropFirst().compactMap { Int($0) }
    /// With somebody's words as big as a watch has them (draw.sh's BIG=1), and a box round any that are cut short or broken in two (`WordFinder`).
    private static let big = ProcessInfo.processInfo.environment["TYREBITER_BIG"] == "1"

    init() {
        URLProtocol.registerClass(SavedPhotos.self)
        // asked for the list of them
        if Self.told.isEmpty {
            for (n, p) in WatchPicture.all.enumerated() { FileHandle.standardOutput.write(Data("picture \(n) \(p.name)\n".utf8)) }
            exit(0)
        }
    }

    var body: some Scene {
        WindowGroup {
            let easel = Easel(picture: WatchPicture.all[Self.told.first ?? 0], page: Self.told.dropFirst().first ?? 0).tint(Palette.blue)
            if #available(watchOS 11.0, *), Self.big { easel.dynamicTypeSize(.accessibility3).textRenderer(WordFinder()) } else { easel }
        }
    }
}

private struct Easel: View {
    /// As tall as a screen's drawn: this many of the watch's.
    static let pages = 6
    let picture: WatchPicture
    let page: Int
    @State private var wrist: WristModel?

    var body: some View {
        Group {
            if let stops = picture.stops { scrolled(stops) } else { tall }
        }
        .task {
            let model = picture.model()
            await model.load()
            wrist = model
        }
    }

    private var tall: some View {
        GeometryReader { room in
            Group {
                if let wrist { picture.screen(wrist).environment(wrist) }
            }
            .frame(width: room.size.width, height: room.size.height * CGFloat(Self.pages), alignment: .top)
            .offset(y: -room.size.height * CGFloat(page))
        }
        .ignoresSafeArea()
    }

    /// Scrolled to the row this screenful starts at.
    private func scrolled(_ stops: @escaping @MainActor (WristModel) -> [@MainActor (ScrollViewProxy) -> Void]) -> some View {
        ScrollViewReader { reader in
            if let wrist {
                picture.screen(wrist).environment(wrist).task {
                    try? await Task.sleep(for: .milliseconds(500))
                    // a row that's never been on the screen isn't there to go to until the ones before it have been, and each
                    // moves a little as it's drawn
                    for go in stops(wrist).prefix(page) {
                        for _ in 0..<2 {
                            go(reader)
                            try? await Task.sleep(for: .milliseconds(250))
                        }
                    }
                }
            }
        }
    }
}

/// One of the watch app's screens, on saved answers.
struct WatchPicture {
    let name: String
    /// The clock it's drawn by.
    var at = "2026-12-30T12:00:00+10:00"
    /// What each address answers with, by file, or as it's written here; the glance is every picture's.
    var answers: [String: String] = [:]
    /// The iPhone's answer when it's asked for a pass; nil when it's out of reach.
    var phone: WristReply? = .pass(WristPass(access: "saved", until: 4_102_444_800))
    /// A list's: how to get to the row each screenful after the first starts at.
    var stops: (@MainActor (WristModel) -> [@MainActor (ScrollViewProxy) -> Void])?
    let screen: @MainActor (WristModel) -> AnyView

    /// The project's own folder on the Mac that built this (a simulator reads the Mac's files).
    static let project = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    static func saved(_ name: String) -> Data { (try? Data(contentsOf: project.appendingPathComponent("tests/fixtures/api/\(name)"))) ?? Data() }

    @MainActor
    func model() -> WristModel {
        guard let file = Bundle.main.url(forResource: "shared", withExtension: "json"), let data = try? Data(contentsOf: file), let shared = try? Shared.load(data),
              let clock = Words.instant(at) else { fatalError("shared.json, or the time \(at)") }
        let site = URL(string: "https://tyrebiter.invalid")!
        let phone = phone
        let api = TyrebiterAPI(site: site, transport: SavedAnswers(files: ["/api/glance": "glance.json"].merging(answers) { $1 }), auth: Auth(store: MemoryTokenStore()))
        return WristModel(api: api, shared: shared, site: site, now: { clock }, ask: { _ in phone })
    }

    /// A screen with the watch's own bar over it.
    @MainActor
    private static func page(_ content: some View) -> AnyView { AnyView(NavigationStack { content }) }

    /// A listing as it was saved, and the member's side of it.
    private static func bidding(_ me: String) -> [String: String] { ["/api/lots/10716": "lot.json", "/api/lots/10716/me": me] }

    /// The parts of a bid, on the saved listing.
    @MainActor
    private static func bid(_ content: (Listing, BidModel) -> some View) -> AnyView {
        guard let listing = try? TyrebiterAPI.parseListing(saved("lot.json")) else { return AnyView(Text("lot.json")) }
        let model = BidModel(listing, now: Words.instant("2026-12-18T16:00:00+10:00") ?? Date(), bids: false)
        return page(Column { content(listing, model) })
    }

    /// The first screen's parts: what's to answer, what closes next, and their latest alerts.
    @MainActor
    private static func parts(_ wrist: WristModel) -> [@MainActor (ScrollViewProxy) -> Void] {
        guard let glance = wrist.glance else { return [] }
        let board = GlanceBoard(glance, now: wrist.now())
        return [
            { reader in if let row = board.toAnswer.first { reader.scrollTo(row.id, anchor: .top) } },
            { reader in if let row = board.closing.first { reader.scrollTo(row.id, anchor: .top) } },
            { reader in if let row = glance.notices.first { reader.scrollTo(row.id, anchor: .top) } },
        ]
    }

    @MainActor static let all: [WatchPicture] = [
        WatchPicture(name: "Home", stops: parts) { _ in AnyView(HomeView()) },
        WatchPicture(name: "Home, nothing yet", answers: ["/api/glance": #"{"member":{"id":"new","name":"NewHere"},"stop":"setup","unread":0,"items":[],"questions":[],"offers":[],"selling":{"live":0,"bid_on":0},"notices":[]}"#]) { _ in AnyView(HomeView()) },
        WatchPicture(name: "Home, logged out", phone: .loggedOut) { _ in AnyView(HomeView()) },
        WatchPicture(name: "Home, out of reach", phone: nil) { _ in AnyView(HomeView()) },
        WatchPicture(name: "Listing, outbid", at: "2026-12-18T16:00:00+10:00", answers: bidding(#"{"state":{"my_max":19500,"my_auto":false,"watched":true}}"#)) { _ in page(LotScreen(id: 10716)) },
        WatchPicture(name: "Listing, Buy Now only", at: "2026-12-29T16:00:00+10:00", answers: ["/api/lots/10760": "lot-buynow.json", "/api/lots/10760/me": "lot-me-buynow.json"]) { _ in page(LotScreen(id: 10760)) },
        WatchPicture(name: "Listing, a counter-offer", at: "2026-12-27T14:10:00+10:00", answers: ["/api/lots/10820": "lot-offers.json", "/api/lots/10820/me": "lot-me-offers.json"]) { _ in page(LotScreen(id: 10820)) },
        WatchPicture(name: "Listing, stolen", answers: ["/api/lots/10832": "lot-stolen.json"]) { _ in page(LotScreen(id: 10832)) },
        WatchPicture(name: "Listing, plus GST", at: "2026-12-29T16:00:00+10:00", answers: ["/api/lots/10719": "lot-plus-gst.json"]) { _ in page(LotScreen(id: 10719)) },
        WatchPicture(name: "Bid, how much", at: "2026-12-18T16:00:00+10:00") { _ in
            bid { _, model in BidAmount(bid: .constant(WristBid(model.side)), side: model.side) {} }
        },
        WatchPicture(name: "Bid, checked", at: "2026-12-18T16:00:00+10:00") { _ in
            bid { listing, model in
                var one = WristBid(model.side)
                one.turn(to: 3)
                one.hold()
                return BidCheck(listing: listing, bid: .constant(one), side: model.side, price: model.box.shownPrice, first: true, busy: false, place: {}, back: {})
            }
        },
        WatchPicture(name: "Bid, someone's higher", at: "2026-12-18T16:00:00+10:00") { wrist in
            let answer = try? JSONDecoder().decode(BidAnswer.self, from: Data(#"{"status":"outbid","current_bid":33500,"reserve_met":false}"#.utf8))
            let how = answer.map { wrist.bidding.done($0, max: 33_000, auto: false) } ?? (false, "")
            return bid { _, _ in BidWent(how: Say(ok: how.0, text: how.1), again: {}) {} }
        },
        WatchPicture(name: "Buy Now, with shipping", at: "2026-12-21T16:00:00+10:00", answers: ["/api/lots/10770/me": "lot-me-shipping.json"]) { _ in AnyView(Buying1()) },
        WatchPicture(name: "An offer to answer") { _ in page(OfferScreen(id: 2)) },
        WatchPicture(name: "An offer, countered") { _ in page(OfferScreen(id: 2, step: AlertStep(.counter, offer: 2))) },
        WatchPicture(name: "A question") { _ in page(QuestionScreen(id: "00000000-0000-4000-8000-000000174007")) },
        WatchPicture(name: "A chat", at: "2026-12-25T15:00:00+10:00", answers: ["/api/chats/9": "chat.json"]) { _ in page(ChatScreen(id: 9)) },
        WatchPicture(name: "An alert") { wrist in page(Group { if let first = wrist.glance?.notices.first { AlertScreen(notice: first) } }) },
        WatchPicture(name: "On a face") { wrist in AnyView(Faces(wrist: wrist)) },
    ]
}

/// Buy Now's step, once the member's side of the listing (their last address) is read.
private struct Buying1: View {
    @Environment(WristModel.self) private var wrist
    @State private var model: BidModel?
    private let listing = try? TyrebiterAPI.parseListing(WatchPicture.saved("lot-shipping.json"))

    var body: some View {
        NavigationStack {
            if let listing, let model { BuyScreen(listing: listing, model: model, way: .only(listing.lot.price)) {} }
        }
        .task {
            guard let listing else { return }
            let next = BidModel(listing, now: wrist.now(), bids: false)
            await next.loadMe(wrist.api, signedIn: true)
            model = next
        }
    }
}

/// What a watch face shows, in each of its shapes, near enough to their sizes.
private struct Faces: View {
    let wrist: WristModel

    var body: some View {
        let words = wrist.w
        let face = wrist.glance.map { WristFace($0, buy: wrist.words.buy, now: wrist.now()) }
        // on the clock on the wall: a face counts down by itself
        let items = (face?.items ?? []).map { i in
            var next = i
            next.ends = Date().addingTimeInterval(i.ends.timeIntervalSince(wrist.now()))
            return next
        }
        let entries = items.prefix(3).map { ClosingEntry(date: Date(), item: $0) } + [ClosingEntry(date: Date()), ClosingEntry(date: Date(), loggedIn: false)]
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(entries.enumerated()), id: \.offset) { _, entry in
                ClosingView(entry: entry, words: words, family: .accessoryRectangular).frame(width: 172, height: 60)
                HStack {
                    ClosingView(entry: entry, words: words, family: .accessoryCircular).frame(width: 46, height: 46)
                    ClosingView(entry: entry, words: words, family: .accessoryInline).lineLimit(1).font(.footnote)
                }
            }
        }
        .padding(.top, 30)
    }
}

/// The API's saved answers in place of the network. Any other address, and anything but a read, isn't in the picture.
private struct SavedAnswers: Transport {
    /// The file each address answers with, or the answer itself.
    let files: [String: String]

    func send(_ request: APIRequest) async throws -> (Data, Int) {
        guard request.method == "GET", let answer = files[request.url.path] else { return (Data(#"{"error":"That isn't in this picture."}"#.utf8), 404) }
        return (answer.hasPrefix("{") ? Data(answer.utf8) : WatchPicture.saved(answer), 200)
    }
}

/// A photograph for every address a screen asks for one at: a made-up ute's, so nothing's fetched.
final class SavedPhotos: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url, let answer = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "image/jpeg"]) else {
            return client?.urlProtocol(self, didFailWithError: URLError(.badURL)) ?? ()
        }
        client?.urlProtocol(self, didReceive: answer, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: WatchPicture.saved("spin-00.jpg"))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
