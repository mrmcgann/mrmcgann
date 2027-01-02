import XCTest

/// Apple's own accessibility audit, over each of the iPhone app's main screens, opened as `ios/Pictures` opens them: what VoiceOver would have no name for,
/// what's too small to press, words that are cut off, too pale, or don't grow with somebody's text size. `ios/Pictures/draw.sh` runs it with AUDIT=1 (on a
/// Mac), and the workflow "iPhone pictures" with its box ticked.
///
/// It goes down each screen a page at a time, writes down what it finds as it goes (audit.txt), and fails once at the end if there's anything.
@MainActor
final class AuditTests: XCTestCase {
    /// What the script says: where to write what's found, which screens, and how many pages down each.
    private static let told = ProcessInfo.processInfo.environment
    private static let pages = 4

    /// What Apple's audit says of something that's as it should be, and why it is.
    private struct Fine {
        let type: XCUIAccessibilityAuditType
        let words: String
        let why: String
    }

    private static let fine: [Fine] = []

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
                    try app.performAccessibilityAudit { issue in
                        let of = issue.element.map { "\($0.label.isEmpty ? $0.identifier : $0.label) (\($0.elementType.rawValue))" } ?? "something"
                        let line = "\(Self.name(issue.auditType)): \(of): \(issue.compactDescription)"
                        if !Self.fine.contains(where: { $0.type == issue.auditType && line.contains($0.words) }), seen.insert(line).inserted { found.append("\(name) | \(line)") }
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
