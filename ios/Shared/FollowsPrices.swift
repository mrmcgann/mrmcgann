import SwiftUI
import TyrebiterKit

/// The prices on a screen of the member's own (their watchlist, their listings), as they change while it's looked at: the iPhone and
/// iPad's, and the watch's.
private struct FollowsPrices: ViewModifier {
    @Environment(\.scenePhase) private var phase
    let prices: LivePrices?
    let bids: Bool
    let lots: @MainActor () -> [Followed]
    let news: @MainActor ([LiveState]) -> Void

    /// Started again when anybody's looking, or what there is to follow, changes.
    private struct Key: Hashable {
        var looking: Bool
        var lots: [Int64]
    }

    func body(content: Content) -> some View {
        let key = Key(looking: phase == .active, lots: prices?.following(lots(), own: true) ?? [])
        content.task(id: key) {
            if key.looking && !key.lots.isEmpty { await prices?.follow(own: true, bids: bids, lots: lots, news: news) }
        }
    }
}

extension View {
    /// Told of each of these listings as it changes: what's on the screen now, and what to do with the news.
    func follows(_ prices: LivePrices?, bids: Bool = false, _ lots: @escaping @MainActor () -> [Followed], news: @escaping @MainActor ([LiveState]) -> Void) -> some View {
        modifier(FollowsPrices(prices: prices, bids: bids, lots: lots, news: news))
    }
}
