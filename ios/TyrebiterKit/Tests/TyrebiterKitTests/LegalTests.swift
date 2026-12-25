import Foundation
import Testing
@testable import TyrebiterKit

/// Help and the legal pages, word for word with the website (tests/fixtures/words/app.json, from src/lib/pageWords.ts:
/// LEGAL_PAGES, HELP_PAGE, helpSearch() and legalRuns()), and the API's own answers (tests/fixtures/api: legal-terms.json,
/// legal-website-terms.json, legal-privacy.json, help.json). The Android app's tests read the same cases.
struct LegalTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    @Test func readsTheCopysBoldAndLinksTheWebsitesWay() {
        let cases = Self.list("legalRuns")
        #expect(cases.count >= 40)
        for c in cases {
            let want: [LegalRun] = {
                guard case let .array(a)? = c["runs"] else { return [] }
                return a.map { LegalRun(text: $0["text"]?.string ?? "", bold: $0["bold"] == true, href: $0["href"]?.string) }
            }()
            #expect(LegalText.runs(c["html"]?.string ?? "") == want, "\(c["html"]?.string ?? "")")
        }
    }

    @Test func searchesHelpTheWebsitesWay() {
        let s = MemberWordsTests.cases["helpSearch"]
        guard case let .array(raw)? = s?["items"], case let .array(cases)? = s?["cases"] else { Issue.record("no cases"); return }
        let items = raw.map { HelpDoc.Item(q: $0["q"]?.string ?? "", a: $0["a"]?.string ?? "") }
        #expect(items.count > 30 && cases.count >= 12)
        for c in cases {
            let r = LegalText.search(items, c["query"]?.string ?? "") { ($0.q, $0.a) }
            let words: [String] = { if case let .array(a)? = c["words"] { return a.compactMap(\.string) }; return [] }()
            let hits: [Int] = { if case let .array(a)? = c["hits"] { return a.compactMap { $0.number.map { Int($0) } } }; return [] }()
            #expect(r.words == words, "\(c)")
            #expect(r.hits.map { h in items.firstIndex(of: h) ?? -1 } == hits, "\(c)")
        }
    }

    @Test func theLegalPagesAndHelpsWords() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.legal)
        #expect(Set(words.pages.keys) == ["terms", "seller-terms", "website-terms", "privacy"])
        #expect(Self.list("legalPages").count == 12)
        for c in Self.list("legalPages") {
            let page = try #require(words.pages[c["doc"]?.string ?? ""])
            let version = c["version"]?.string
            #expect(page.lede(version) == c["lede"]?.string, "\(c)")
            #expect(page.notice?(version) == c["notice"]?.string, "\(c)")
        }
        let help = try #require(words.help)
        #expect(help["heading"] == "How can we help?" && help.tiles.count == 7)
        for c in Self.list("helpWords") {
            if let n = c["n"]?.number { #expect(help.answers(Int(n)) == c["answers"]?.string) }
            if let email = c["email"]?.string { #expect(help.still(phone: c["phone"]?.string, email: email) == c["still"]?.string, "\(c)") }
        }
        // each page's own address opens it in the app
        for (doc, page) in words.pages {
            #expect(Route.fromLink(page.path) == .legal(doc: doc, anchor: nil), "\(doc)")
            #expect(Route.fromLink(page.path)?.isReading == true)
        }
    }

    @Test func linksToHelpAndTheLegalPages() {
        #expect(Route.fromLink("/terms#m-rights") == .legal(doc: "terms", anchor: "m-rights"))
        #expect(Route.fromLink("https://tyrebiter.com.au/seller-agreement") == .legal(doc: "seller-terms", anchor: nil))
        #expect(Route.fromLink("/help#h-feedback") == .help(anchor: "h-feedback"))
        #expect(Route.fromLink("/help") == .help(anchor: nil))
        #expect(Route.fromLink("/help#") == .help(anchor: nil))
        #expect(Route.fromLink("/terms/extra") == nil)
        #expect(Route.fromLink("/sell")?.isReading != true && Route.fromLink("/stores")?.isReading == false)
    }

    /// The API's own answers, as the app reads them.
    @Test func readsTheAPIsDocuments() async throws {
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: SavedAnswers(answers: [
            "/api/legal/terms": (try Fixture.api("legal-terms.json"), 200),
            "/api/legal/website-terms": (try Fixture.api("legal-website-terms.json"), 200),
            "/api/legal/privacy": (try Fixture.api("legal-privacy.json"), 200),
            "/api/legal/help": (try Fixture.api("help.json"), 200),
        ]))
        let terms = try await api.legal("terms")
        #expect(terms.doc == "terms" && terms.html && terms.version?.hasPrefix("Version ") == true)
        #expect(terms.sections.count >= 10 && terms.sections.allSatisfy { !$0.id.isEmpty && !$0.title.isEmpty && !$0.paras.isEmpty })
        #expect(terms.sections.contains { $0.id == "m-rights" })
        // bold in the terms, links in the website terms, nothing left over of either
        let bold = terms.sections.flatMap(\.paras).flatMap { LegalText.runs($0) }
        #expect(bold.contains { $0.bold } && !bold.contains { $0.text.contains("<") })
        let site = try await api.legal("website-terms")
        let links = site.sections.flatMap(\.paras).flatMap { LegalText.runs($0) }.compactMap(\.href)
        #expect(links.contains("/terms") && links.contains("/privacy") && links.filter { $0 != "/api-terms" }.allSatisfy { Route.fromLink($0)?.isReading == true })
        // the API terms (migration 140) are the website's, for developers: they open there
        #expect(links.contains("/api-terms") && Route.fromLink("/api-terms")?.isReading != true)
        // the privacy policy: a heading and its text each
        let privacy = try await api.legal("privacy")
        #expect(!privacy.html && privacy.version == nil && privacy.sections.count >= 8 && privacy.sections.allSatisfy { $0.id == $0.title && $0.paras.count == 1 })
        let help = try await api.help()
        #expect(help.sections.count >= 5 && help.items.count > 30 && help.sections.contains { $0.id == "h-feedback" })
        #expect(LegalText.search(help.items, "buyer fees") { ($0.q, $0.a) }.hits.first?.q == "Are there any buyer fees?")
        await #expect(throws: APIError.notFound) { try await api.legal("nope") }
    }
}
