import AppIntents
import SwiftUI
import TyrebiterKit

// What Siri says about a member's bids and listings (register section 128), on the iPhone and iPad and on the watch: one
// answer from the API (GET /api/glance), as the member, in the words the two share (the kit's Spoken). It never bids or buys.
// Each app says how it asks (`SiriSource`: Siri.swift, WatchSiri.swift) and has its own list of shortcuts. The names are
// written out here because Apple reads them from the code as it's built; tests/unit/alertacts.test.mjs holds them to
// src/lib/glanceWords.ts.

/// An answer: what's said, and the listings it's about.
struct SiriAnswer: Sendable {
    var said: String
    var rows: [SpokenRow] = []

    /// Asks the API as the member, and says it; or says why it couldn't.
    @MainActor
    static func of(_ say: (Spoken, Glance) -> SiriAnswer) async -> SiriAnswer {
        let words = SiriSource.words
        guard let siri = words.siri else { return SiriAnswer(said: "") }
        do {
            let glance = try await SiriSource.glance()
            return say(Spoken(siri, buy: words.buy, now: Date()), glance)
        } catch {
            return SiriAnswer(said: Spoken(siri, buy: words.buy, now: Date()).why(error))
        }
    }
}

/// The listings shown under what's said.
struct SiriRows: View {
    let rows: [SpokenRow]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(rows) { r in
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.title).font(.headline).lineLimit(2)
                    if !r.line.isEmpty { Text(r.line).font(.subheadline) }
                    Text(r.closes).font(.subheadline).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(rows.isEmpty ? 0 : 12)
    }
}

struct CheckBidsIntent: AppIntent {
    static let title: LocalizedStringResource = "Check my bids"
    static let description = IntentDescription("Says which auctions you're winning, where you've been outbid, and what closes first.")
    /// Theirs alone: only once the device is unlocked.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = await SiriAnswer.of { SiriAnswer(said: $0.bids($1), rows: $0.bidRows($1)) }
        return .result(dialog: "\(answer.said)", view: SiriRows(rows: answer.rows))
    }
}

struct ClosingSoonIntent: AppIntent {
    static let title: LocalizedStringResource = "What's closing soon"
    static let description = IntentDescription("Says which listings you're watching or bidding on close in the next day.")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = await SiriAnswer.of { SiriAnswer(said: $0.closing($1), rows: $0.closingRows($1)) }
        return .result(dialog: "\(answer.said)", view: SiriRows(rows: answer.rows))
    }
}

struct CheckListingsIntent: AppIntent {
    static let title: LocalizedStringResource = "Check my listings"
    static let description = IntentDescription("Says how your listings are going, and what's waiting for your answer.")
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = await SiriAnswer.of { SiriAnswer(said: $0.listings($1), rows: $0.listingRows($1)) }
        return .result(dialog: "\(answer.said)", view: SiriRows(rows: answer.rows))
    }
}
