import SwiftUI
import TyrebiterKit
import WidgetKit

/// "Closing next", on a watch face (register section 128): what they're bidding on or watching that closes next, how long's
/// left, and whether they've been outbid. The watch app leaves it the list (FaceStore); it moves on to the next one by itself
/// as each closes, and a tap opens the listing.
@main
struct ClosingFace: Widget {
    /// The watch app's own words, in here too.
    private static let words: WordSet = {
        guard let file = Bundle.main.url(forResource: "shared", withExtension: "json"), let data = try? Data(contentsOf: file) else { return WordSet() }
        return (try? Shared.load(data))?.words.wrist ?? WordSet()
    }()

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "closing", provider: ClosingProvider()) { entry in ClosingWidget(entry: entry, words: Self.words) }
            .configurationDisplayName(Self.words.map("face")["name"] ?? "")
            .description(Self.words.map("face")["about"] ?? "")
            .supportedFamilies([.accessoryRectangular, .accessoryCircular, .accessoryCorner, .accessoryInline])
    }
}

struct ClosingProvider: TimelineProvider {
    func placeholder(in context: Context) -> ClosingEntry { ClosingEntry(date: Date()) }

    func getSnapshot(in context: Context, completion: @escaping (ClosingEntry) -> Void) { completion(Self.entries(from: Date())[0]) }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ClosingEntry>) -> Void) {
        // the app asks for another once it's read something new
        completion(Timeline(entries: Self.entries(from: Date()), policy: .never))
    }

    /// From now, and as each one closes.
    private static func entries(from now: Date) -> [ClosingEntry] {
        guard let face = FaceStore.load(), face.loggedIn else { return [ClosingEntry(date: now, loggedIn: false)] }
        return face.moments(from: now).map { ClosingEntry(date: $0, item: face.shown(at: $0)) }
    }
}

private struct ClosingWidget: View {
    @Environment(\.widgetFamily) private var family
    let entry: ClosingEntry
    let words: WordSet

    var body: some View {
        ClosingView(entry: entry, words: words, family: family)
            .widgetURL(entry.item.flatMap { item in
                (Bundle.main.object(forInfoDictionaryKey: "TyrebiterSiteURL") as? String).flatMap { URL(string: "\($0)/lot/\(item.id)") }
            })
            .containerBackground(for: .widget) { Color.clear }
    }
}
