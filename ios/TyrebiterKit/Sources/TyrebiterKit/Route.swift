import Foundation

/// Where you are in the app. Each tab keeps its own stack of these, so going back works the Trade Me way.
public enum Route: Hashable, Codable, Sendable {
    case discover, categories, search, notifications, watchlists, account
    /// Results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending").
    case results(query: String, title: String)
    case listing(id: Int64)

    /// A link to the website that the app can open itself (universal links): a listing, for now.
    public static func fromLink(_ path: String?) -> Route? {
        guard let path else { return nil }
        let parts = path.split(separator: "/", omittingEmptySubsequences: true)
        guard parts.count == 2, parts[0] == "lot", let id = Int64(parts[1]), id > 0 else { return nil }
        return .listing(id: id)
    }
}

/// The four tabs, as Trade Me's app has them.
public enum AppTab: String, CaseIterable, Sendable {
    case discover, notifications, watchlists, account

    public var title: String {
        switch self {
        case .discover: "Discover"
        case .notifications: "Notifications"
        case .watchlists: "Watchlists"
        case .account: "My Tyrebiter"
        }
    }
}
