import AppIntents
import SwiftUI
import TyrebiterKit

// Siri and the Shortcuts app on an iPhone and iPad (register section 128), as the reference site's app has them for what's done
// most: how their bids and listings are going, said there and then (Shared/SiriAnswers.swift), and four that open the app at a
// search, a new listing or a saved search. None of them bids or buys. What's said to Siri is written out here because Apple
// reads it from the code as it's built (every phrase names the app); tests/unit/alertacts.test.mjs holds it to
// src/lib/glanceWords.ts.

/// How the answers ask, here: with the app's own session, whether or not its screens are open.
@MainActor
enum SiriSource {
    static var words: SharedWords { Running.app.words }
    static func glance() async throws -> Glance { try await Running.app.api.glance() }
}

/// Where a shortcut leads in the app: kept till its screens are ready.
@MainActor
enum SiriDoor {
    private static weak var nav: Navigator?
    private static var waiting: Route?

    static func connect(_ to: Navigator) {
        nav = to
        if let next = waiting {
            waiting = nil
            open(next)
        }
    }

    static func open(_ route: Route) {
        guard let nav else { waiting = route; return }
        nav.sheet = nil
        nav.go(route)
    }
}

struct SearchTyrebiterIntent: AppIntent {
    static let title: LocalizedStringResource = "Search Tyrebiter"
    static let description = IntentDescription("Searches for what you say, and shows the results.")
    static let openAppWhenRun: Bool = true

    @Parameter(title: "Search for", requestValueDialog: "What are you looking for?")
    var words: String

    static var parameterSummary: some ParameterSummary { Summary("Search Tyrebiter for \(\.$words)") }

    @MainActor
    func perform() async throws -> some IntentResult {
        let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
        SiriDoor.open(text.isEmpty ? .search : .results(query: "q=\(TyrebiterAPI.enc(text))", title: text))
        return .result()
    }
}

struct StartListingIntent: AppIntent {
    static let title: LocalizedStringResource = "Start a listing"
    static let description = IntentDescription("Opens Start a listing, to sell something.")
    static let openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        SiriDoor.open(.listItem(id: nil))
        return .result()
    }
}

struct OpenSavedSearchIntent: AppIntent {
    static let title: LocalizedStringResource = "Open a saved search"
    static let description = IntentDescription("Opens one of your saved searches, with what's new.")
    static let openAppWhenRun: Bool = true
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Saved search", requestValueDialog: "Which saved search?")
    var search: SavedSearchEntity

    static var parameterSummary: some ParameterSummary { Summary("Open \(\.$search)") }

    @MainActor
    func perform() async throws -> some IntentResult {
        // as it is now: changed, it's opened as changed; deleted, there are the rest
        let mine = try? await Running.app.api.savedSearches().first { $0.id == search.id }
        SiriDoor.open(mine.map { .results(query: $0.openQuery, title: $0.label) } ?? .savedSearches)
        return .result()
    }
}

/// One of the member's saved searches, by its name.
struct SavedSearchEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Saved search"
    static let defaultQuery = SavedSearchFinder()

    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

/// Finds them for Siri and the Shortcuts app: none while nobody's logged in.
struct SavedSearchFinder: EntityStringQuery {
    func suggestedEntities() async throws -> [SavedSearchEntity] {
        let mine = (try? await Running.app.api.savedSearches()) ?? []
        return mine.map { SavedSearchEntity(id: $0.id, name: $0.label) }
    }

    func entities(for ids: [String]) async throws -> [SavedSearchEntity] { try await suggestedEntities().filter { ids.contains($0.id) } }

    func entities(matching text: String) async throws -> [SavedSearchEntity] {
        try await suggestedEntities().filter { $0.name.localizedCaseInsensitiveContains(text) }
    }
}

struct TyrebiterShortcuts: AppShortcutsProvider {
    static let shortcutTileColor: ShortcutTileColor = .blue

    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: CheckBidsIntent(),
                    phrases: ["How are my \(.applicationName) bids", "Check my bids on \(.applicationName)", "Am I winning on \(.applicationName)"],
                    shortTitle: "My bids", systemImageName: "dollarsign.circle")
        AppShortcut(intent: ClosingSoonIntent(),
                    phrases: ["What's closing soon on \(.applicationName)", "What closes next on \(.applicationName)"],
                    shortTitle: "Closing soon", systemImageName: "clock")
        AppShortcut(intent: SearchTyrebiterIntent(),
                    phrases: ["Search \(.applicationName)", "Find something on \(.applicationName)"],
                    shortTitle: "Search", systemImageName: "magnifyingglass")
        AppShortcut(intent: CheckListingsIntent(),
                    phrases: ["How are my \(.applicationName) listings", "Check my listings on \(.applicationName)"],
                    shortTitle: "My listings", systemImageName: "tag")
        AppShortcut(intent: StartListingIntent(),
                    phrases: ["Start a \(.applicationName) listing", "Sell something on \(.applicationName)"],
                    shortTitle: "Start a listing", systemImageName: "plus.circle")
        AppShortcut(intent: OpenSavedSearchIntent(),
                    phrases: ["Open my \(\.$search) search on \(.applicationName)", "Open a saved search on \(.applicationName)"],
                    shortTitle: "Saved search", systemImageName: "heart")
    }
}

/// On Alerts: that Siri knows Tyrebiter, with the way to see and change every shortcut (Apple's own button).
struct SiriPart: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        if let page = app.words.siri?.page {
            VStack(alignment: .leading, spacing: 10) {
                Text(page["title"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(page["line"]).font(Txt.small).foregroundStyle(Palette.muted)
                ShortcutsLink().shortcutsLinkStyle(.automaticOutline)
            }
        }
    }
}
