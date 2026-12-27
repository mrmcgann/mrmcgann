import Foundation

/// A listing's YouTube video (migration 124; register section 72), the reference site's way: a link to a video on YouTube, never an
/// upload. The words, the patterns and YouTube's hosts are shared.json's `words.video` (src/lib/listingVideo.ts); a
/// link is read here as the website reads it (`id(_:)` = youtubeId(), held by app.json's youtubeId cases), and the API
/// reads it again and asks YouTube before the database keeps its id.
public struct VideoWords: Decodable, Sendable, Hashable {
    public var words: [String: String]
    public var rx: [String: String]
    public var hosts: [String]
    public var shortHosts: [String]

    enum CodingKeys: String, CodingKey { case words, rx, hosts, shortHosts }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        words = c.or(.words, [:])
        rx = c.or(.rx, [:])
        hosts = c.or(.hosts, [])
        shortHosts = c.or(.shortHosts, [])
    }

    /// One of its words ("add" -> "Add video").
    public subscript(_ key: String) -> String { words[key] ?? "" }

    /// "A listing can have 10 photos and videos in all: remove a photo to add a video."
    public func noRoom(_ max: Int) -> String { Words.fill(self["noRoom"], ["max": String(max)]) }

    /// "Play the video of the 2019 Toyota HiLux SR5", what a screen reader says of the video.
    public func playLabel(_ title: String) -> String { Words.fill(self["playLabel"], ["title": title]) }

    /// videoOpen(): a video can go on anything but a car part or car stereo, and on those from a business with a store.
    public static func open(parts: Bool, store: Bool) -> Bool { !parts || store }

    private func whole(_ key: String, _ text: String) -> NSRegularExpression? {
        guard let p = rx[key] else { return nil }
        return try? NSRegularExpression(pattern: p)
    }

    private func match(_ key: String, _ text: String) -> NSTextCheckingResult? {
        whole(key, text)?.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    }

    private func group(_ key: String, _ text: String) -> String? {
        guard let m = match(key, text), m.numberOfRanges > 1, let r = Range(m.range(at: 1), in: text) else { return nil }
        return String(text[r])
    }

    /// youtubeId(): the video a seller pasted, from YouTube's Share link (youtu.be/…), the page's own address
    /// (youtube.com/watch?v=…, with or without https:// and www.), a Short, a live stream or the player's address, or the
    /// id itself (the reference site's key code, with or without "v="). Nil for anything else.
    public func id(_ text: String?) -> String? {
        let t = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty || t.count > 300 { return nil }
        if match("id", t) != nil { return t }
        if let key = group("key", t) { return key }
        let lower = t.lowercased()
        let address = lower.hasPrefix("https://") || lower.hasPrefix("http://") ? t : "https://" + t
        guard let u = URLComponents(string: address), let scheme = u.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = u.host?.lowercased() else { return nil }
        let path = u.percentEncodedPath
        if shortHosts.contains(host) { return group("short", path) }
        guard hosts.contains(host) else { return nil }
        if path == "/watch" {
            guard let v = u.queryItems?.first(where: { $0.name == "v" })?.value, match("id", v) != nil else { return nil }
            return v
        }
        return group("path", path)
    }

    /// youtubeWatch(): its page on YouTube, where the apps open it.
    public static func watch(_ id: String) -> URL? { URL(string: "https://www.youtube.com/watch?v=\(id)") }
}

/// What the API said once a listing's video was saved or taken off (POST /api/listings/video).
public struct VideoSaved: Decodable, Sendable, Hashable {
    public var video: String?
    public var said: String

    enum CodingKeys: String, CodingKey { case video, said }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        video = c.maybe(.video)
        said = c.or(.said, "")
    }
}

extension TyrebiterAPI {
    /// A listing's video saved (the link as it was pasted: the API reads it and asks YouTube), or taken off ("").
    public func setVideo(lotId: Int64, video: String) async throws -> VideoSaved {
        try decode(VideoSaved.self, try await call("POST", "/api/listings/video", body: ["lotId": .number(Double(lotId)), "video": .string(video)]))
    }
}
