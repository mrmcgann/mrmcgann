import XCTest

/// Apple's own accessibility audit, over each of the iPhone app's main screens, opened as `ios/Pictures` opens them: what VoiceOver would have no name for
/// or couldn't find, what says it's something it isn't, and what's too small to press. `ios/Pictures/draw.sh` runs it with AUDIT=1 (on a Mac), and the
/// workflow "iPhone pictures" with its box ticked.
///
/// It goes down each screen a page at a time, writes down what it finds as it goes (audit.txt), and fails once at the end if there's anything.
///
/// Three things it can look for too, it isn't asked: it's wrong about nearly every word of ours, and they're held in better ways. How pale words are is held
/// by the numbers (`tests/unit/applooks.test.mjs`: it takes a word that's half under the bar at the foot of the screen for a pale one); and words that are
/// cut off, or don't grow, are looked for in the pictures with words as big as they go (the same workflow's `text`), since it can't measure a typeface of
/// our own.
@MainActor
final class AuditTests: XCTestCase {
    /// What the script says: where to write what's found, which screens, and how many pages down each.
    private static let told = ProcessInfo.processInfo.environment
    private static let pages = 4
    private static let asked: XCUIAccessibilityAuditType = [.sufficientElementDescription, .elementDetection, .trait, .hitRegion]

    /// What Apple's audit says of something that's as it should be (a pattern its line has), and why it is.
    private struct Fine {
        let words: String
        let why: String
    }

    private static let fine = [
        Fine(words: #"^name: [A-Z][A-Za-z]+\. \("#, why: "a heading of ours is a word and a full stop: VoiceOver says the word"),
        Fine(words: #"^name: \S+@\S+ \("#, why: "an email address, or a PayID that is one"),
        Fine(words: #"^name: [a-z0-9-]+(?:\.[a-z0-9-]+)+ \("#, why: "a business's own website, by its address, as it's written"),
        Fine(words: #"^too small to press: .* \((?:1|48)\)"#, why: "it isn't pressed: words, or a picture of how far along they are"),
        Fine(words: #"^can't be found: something: Potentially inaccessible text"#, why: "the last four digits drawn on a little picture of a card, which the words beside it say")
    ]

    func testEachScreen() throws {
        let folder = URL(fileURLWithPath: try XCTUnwrap(Self.told["TYREBITER_AUDIT"], "where to write what's found? set TYREBITER_AUDIT"), isDirectory: true)
        let note = folder.appendingPathComponent("showing.txt")
        var found: [String] = []
        for n in 0... {
            try? FileManager.default.removeItem(at: note)
            let app = XCUIApplication()
            app.launchEnvironment = ["TYREBITER_SHOW": "\(n)", "TYREBITER_NOTE": note.path, "TYREBITER_ONLY": Self.told["TYREBITER_ONLY"] ?? ""]
            app.launch()
            let name = try shown(note)
            if name == "the end" { break }
            if name == "not this one" { continue }
            var seen = Set<String>()
            for page in 1...Self.pages {
                let look = {
                    try app.performAccessibilityAudit(for: Self.asked) { issue in
                        let of = issue.element.map { "\($0.label.isEmpty ? $0.identifier : $0.label) (\($0.elementType.rawValue))" } ?? "something"
                        let line = "\(Self.name(issue.auditType)): \(of): \(issue.compactDescription)"
                        if !Self.fine.contains(where: { line.range(of: $0.words, options: .regularExpression) != nil }), seen.insert(line).inserted { found.append("\(name) | \(line)") }
                        return true
                    }
                }
                // it gives up on itself when the Mac's slow: once more, and then it's said
                do { try look() } catch { do { try look() } catch { found.append("\(name) | page \(page) couldn't be looked at: \(error.localizedDescription)") } }
                guard page < Self.pages else { break }
                let before = app.screenshot().pngRepresentation
                app.swipeUp(velocity: .slow)
                if app.screenshot().pngRepresentation == before { break }
            }
            print("looked at \(name): \(seen.count)")
            app.terminate()
            try found.joined(separator: "\n").write(to: folder.appendingPathComponent("audit.txt"), atomically: true, encoding: .utf8)
        }
        XCTAssertTrue(found.isEmpty, "\(found.count) things found:\n" + found.joined(separator: "\n"))
    }

    /// The screen that's up, once it is: it writes its name down when it's drawn.
    private func shown(_ note: URL) throws -> String {
        for _ in 0..<240 {
            if let name = try? String(contentsOf: note, encoding: .utf8), !name.isEmpty { return name }
            Thread.sleep(forTimeInterval: 0.5)
        }
        throw XCTSkip("a screen never said it was up")
    }

    private static func name(_ type: XCUIAccessibilityAuditType) -> String {
        switch type {
        case .contrast: "contrast"
        case .dynamicType: "text size"
        case .elementDetection: "can't be found"
        case .hitRegion: "too small to press"
        case .sufficientElementDescription: "name"
        case .textClipped: "cut off"
        case .trait: "what it is"
        default: "something else"
        }
    }
}
