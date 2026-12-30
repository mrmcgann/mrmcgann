import AppIntents
import TyrebiterKit

// Siri on the watch (register section 128): how their bids and listings are going, said there and then in the iPhone app's
// own words (Shared/SiriAnswers.swift). None of it bids or buys. What's said to Siri is written out here because Apple reads
// it from the code as it's built; tests/unit/alertacts.test.mjs holds it to src/lib/glanceWords.ts.

/// How the answers ask, here: with the pass the iPhone lends.
@MainActor
enum SiriSource {
    static var words: SharedWords { Worn.app.words }
    static func glance() async throws -> Glance { try await Worn.app.forSiri() }
}

struct WatchShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: CheckBidsIntent(),
                    phrases: ["How are my \(.applicationName) bids", "Check my bids on \(.applicationName)", "Am I winning on \(.applicationName)"],
                    shortTitle: "My bids", systemImageName: "dollarsign.circle")
        AppShortcut(intent: ClosingSoonIntent(),
                    phrases: ["What's closing soon on \(.applicationName)", "What closes next on \(.applicationName)"],
                    shortTitle: "Closing soon", systemImageName: "clock")
        AppShortcut(intent: CheckListingsIntent(),
                    phrases: ["How are my \(.applicationName) listings", "Check my listings on \(.applicationName)"],
                    shortTitle: "My listings", systemImageName: "tag")
    }
}
