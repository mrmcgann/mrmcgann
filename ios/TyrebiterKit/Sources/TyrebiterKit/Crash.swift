import Foundation

/// What stopped the app, told to our own API (POST /api/errors), so that we know it keeps crashing before anybody has to write in (CLAUDE.md,
/// "Early warning"): what went wrong, where in the code, which of the app's screens it was on, and which version it was. Never who, nor what
/// was on the screen; and the API takes out anything that looks personal before it keeps any of it. An app that's crashed can't safely do a
/// thing itself, so iOS says so the next time it opens (the app's CrashWatch.swift).
public struct CrashReport: Equatable, Sendable {
    public var name: String
    public var message: String
    /// Each step of what it was doing, a line each: the part of it, and how far in.
    public var stack: String
    /// The screen by its name alone ("/app/listing").
    public var page: String
    public var version: String

    public init(name: String, message: String, stack: String, page: String, version: String) {
        self.name = name
        self.message = message
        self.stack = stack
        self.page = page
        self.version = version
    }

    /// As the API reads it: well within what it takes (8,000 characters).
    public var body: JSON {
        let said = String(message.prefix(500)).trimmingCharacters(in: .whitespacesAndNewlines)
        return [
            "app": "ios", "k": "crash", "n": .string(String(name.prefix(120))), "m": .string(said.isEmpty ? "No reason given" : said), "s": .string(String(stack.prefix(5_000))),
            "p": .string(page), "v": .string(version),
        ]
    }
}

public enum Crashes {
    /// What iOS says of one: the signal that stopped it, its own few words about why, and what the app was doing (MXCallStackTree's JSON).
    public static func report(signal: Int?, reason: String?, tree: Data, page: String, version: String) -> CrashReport {
        let name = signal.map { names[$0]?.name ?? "Signal \($0)" } ?? "Crash"
        let plain = signal.flatMap { names[$0]?.means }
        return CrashReport(name: name, message: [plain, reason].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ". "), stack: frames(tree).joined(separator: "\n"), page: page, version: version)
    }

    private static let names: [Int: (name: String, means: String)] = [
        4: ("SIGILL", "It came to something it can't do"), 5: ("SIGTRAP", "Our own code stopped it: something wasn't there, or was out of range"), 6: ("SIGABRT", "It gave up"),
        8: ("SIGFPE", "A sum with no answer"), 9: ("SIGKILL", "iOS closed it"), 10: ("SIGBUS", "It looked somewhere there's nothing"), 11: ("SIGSEGV", "It looked somewhere there's nothing"),
    ]

    /// The part of it that crashed, from where it did outwards, the first 25 steps. Xcode's Organizer has the same with the code's lines named.
    public static func frames(_ tree: Data) -> [String] {
        guard let all = try? JSONDecoder().decode(JSON.self, from: tree), case let .array(stacks)? = all["callStacks"] ?? all["callStackTree"]?["callStacks"] else { return [] }
        guard let its = stacks.first(where: { $0["threadAttributed"]?.bool == true }) ?? stacks.first, case let .array(roots)? = its["callStackRootFrames"] else { return [] }
        var lines: [String] = []
        var next = roots.first
        while let frame = next, lines.count < 25 {
            lines.append("\(frame["binaryName"]?.string ?? "?") +\(Words.plain(frame["offsetIntoBinaryTextSegment"]?.number ?? 0))")
            if case let .array(inner)? = frame["subFrames"] { next = inner.first } else { next = nil }
        }
        return lines
    }

    /// The screen that's showing by its name alone, from what Steady's told ("discover 2 listing(id: 12)": its tab, how deep, which): never which listing, or what they searched for.
    public static func page(_ showing: String) -> String {
        let parts = showing.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: false)
        let screen = parts.count > 2 ? parts[2].prefix { $0.isLetter || $0.isNumber } : ""
        return "/app/\(screen.isEmpty ? parts.first.map(String.init) ?? "" : String(screen))"
    }
}

extension TyrebiterAPI {
    /// POST /api/errors: nobody's waiting on it, so one that can't be told is let go.
    public func crashed(_ report: CrashReport) async {
        _ = try? await raw("POST", "/api/errors", body: report.body, token: nil, once: true)
    }
}
