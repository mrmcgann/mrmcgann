import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum APIError: Error, Equatable, Sendable {
    /// The listing (or page) isn't there: taken down, or never was.
    case notFound
    case http(Int)
}

/// What the API said when it refused something, in its own words (the website's), or that it couldn't be reached.
public struct APIFailure: Error, Equatable, Sendable {
    /// 0 when the API couldn't be reached.
    public var status: Int
    public var message: String
    /// The API's code for what happened ("signed_out", "confirm_email", "two_step"…), when it gave one.
    public var code: String?
    /// Each field's problem, as the form shows it ({ errors } from joining and the details form).
    public var fields: [String: String]
    /// What has to finish first (deleting an account).
    public var blockers: [String]
    /// What it costs to go ahead (a live listing's change into a higher price band: code "edit_fee").
    public var due: Double?
    /// And that it goes on the business's monthly account (migration 82), not off the balance.
    public var account: Bool
    /// Something pressed that was never answered, however often it was sent: it may have been done (Steady).
    public var unanswered: Bool
    /// The small sum the API wants first from a device it doesn't know (code "puzzle").
    public var puzzle: Puzzle?

    public init(status: Int, message: String, code: String? = nil, fields: [String: String] = [:], blockers: [String] = [], due: Double? = nil, account: Bool = false,
                unanswered: Bool = false) {
        self.status = status
        self.message = message
        self.code = code
        self.fields = fields
        self.blockers = blockers
        self.due = due
        self.account = account
        self.unanswered = unanswered
    }

    // not "you're offline": it may be Tyrebiter that can't be reached (Reach shows the banner then)
    public static let offline = APIFailure(status: 0, message: "We couldn't reach Tyrebiter. Check your connection and try again.")
    public static let signedOut = APIFailure(status: 401, message: "Log in again.", code: "signed_out")
    static let fallback = "Something went wrong. Please try again."

    public var isOffline: Bool { status == 0 }
    /// Not signed in (or not any more): the member signs in again.
    public var isSignedOut: Bool { status == 401 && code != "two_step" }

    /// The Terms have to be agreed to first: a 409 that's about nothing else (one still being done, or done already, says so by its code).
    public var isTerms: Bool { status == 409 && code == nil }

    /// The API's refusal as it sent it: { error, code, errors, blockers, due, account }.
    static func from(_ data: Data, status: Int) -> APIFailure {
        struct Answer: Decodable {
            var error: String?
            var code: String?
            var errors: [String: String]?
            var blockers: [String]?
            var due: JSON?
            var account: JSON?
            var unanswered: Bool?
            var puzzle: JSON?
        }
        let a = try? JSONDecoder().decode(Answer.self, from: data)
        let fields = a?.errors ?? [:]
        let message = a?.error ?? fields.values.sorted().first ?? fallback
        let due = a?.due.map(\.jsNumber).flatMap { $0.isFinite ? $0 : nil }
        var failure = APIFailure(status: status, message: message, code: a?.code, fields: fields, blockers: a?.blockers ?? [], due: due, account: a?.account?.bool ?? false,
                                 unanswered: a?.unanswered ?? false)
        failure.puzzle = Puzzle(a?.puzzle)
        return failure
    }
}

/// One call to the API.
public struct APIRequest: Sendable, Equatable {
    public var method: String
    public var url: URL
    /// The member's access token, when it's their call.
    public var token: String?
    public var body: Data?
    /// What the body is: JSON, unless it says otherwise (a photo goes as multipart form data).
    public var contentType: String?
    /// This phone's key for our own sign-in (X-Device), on /api/auth calls only.
    public var device: String?
    /// The public half of the key this device signs with (X-Device-Key), on /api/auth calls only, and what it's signed (X-Device-Proof)
    /// when a session's being carried on (DeviceSigner).
    public var key: String?
    public var proof: String?
    /// Asked for, or sent, just the once: it's asked for again in a moment anyway (a live price), or nobody pressed it.
    public var once = false
    /// Beside what's on the screen (the app's settings, the ads), so it says nothing about how old that is.
    public var beside = false
    /// Kept waiting on purpose until there's something to say (LivePrices): one that doesn't come says nothing about whether
    /// we're answering.
    public var held = false
    /// How long it gets (seconds), when that isn't the usual 20.
    public var seconds: Double?
    /// How long there is for all of it, however often it's sent (what's typed in an alert goes from behind the lock screen, where
    /// an app has half a minute).
    public var within: Double?
    /// What a press is called (Idempotency-Key): the same however often it's sent, so it's only ever done once (Steady).
    public var name: String?

    public static let nameHeader = "Idempotency-Key"

    public init(method: String, url: URL, token: String? = nil, body: Data? = nil, contentType: String? = nil, device: String? = nil, once: Bool = false,
                beside: Bool = false, within: Double? = nil) {
        self.method = method
        self.url = url
        self.token = token
        self.body = body
        self.contentType = contentType
        self.device = device
        self.once = once
        self.beside = beside
        self.within = within
    }
}

/// What came back: the body, the status and the headers (lower case names).
public struct APIAnswer: Sendable {
    public var data: Data
    public var status: Int
    public var headers: [String: String]

    public init(data: Data, status: Int, headers: [String: String] = [:]) {
        self.data = data
        self.status = status
        self.headers = headers
    }
}

/// A form with files in it, as a browser sends one (multipart/form-data): a listing's photos, a report's pictures.
struct Multipart {
    struct File {
        var name: String
        var filename: String
        /// A JPEG the app has redrawn.
        var data: Data
    }

    let contentType: String
    let body: Data

    init(fields: [(String, String)] = [], files: [File]) {
        let boundary = "tyrebiter-\(UUID().uuidString)"
        var out = Data()
        func line(_ s: String) { out.append(Data(s.utf8)) }
        for (name, value) in fields { line("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n") }
        for f in files {
            line("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(f.name)\"; filename=\"\(f.filename)\"\r\nContent-Type: image/jpeg\r\n\r\n")
            out.append(f.data)
            line("\r\n")
        }
        line("--\(boundary)--\r\n")
        body = out
        contentType = "multipart/form-data; boundary=\(boundary)"
    }
}

/// How the app reaches the API: the network in the app, saved answers in the tests.
public protocol Transport: Sendable {
    func send(_ request: APIRequest) async throws -> (Data, Int)
    /// One that's big, or takes the API a while (a spin's pictures, its background blurred): it's given minutes rather than
    /// seconds, and says how much of it has gone, from 0 to 1.
    func send(_ request: APIRequest, gone: @escaping @Sendable (Double) -> Void) async throws -> (Data, Int)
    /// The same as sending it, with the answer's headers.
    func answer(_ request: APIRequest) async throws -> APIAnswer
    /// The last good answer to this that's kept on the device, and when it came.
    func kept(_ request: APIRequest) -> (data: Data, at: Date)?
    func keep(_ request: APIRequest, _ data: Data, at: Date)
}

extension Transport {
    public func answer(_ request: APIRequest) async throws -> APIAnswer {
        let (data, status) = try await send(request)
        return APIAnswer(data: data, status: status)
    }

    public func kept(_ request: APIRequest) -> (data: Data, at: Date)? { nil }
    public func keep(_ request: APIRequest, _ data: Data, at: Date) {}

    public func send(_ request: APIRequest, gone: @escaping @Sendable (Double) -> Void) async throws -> (Data, Int) {
        let answer = try await send(request)
        gone(1)
        return answer
    }
}

#if !canImport(FoundationNetworking)
/// Says how much of a big one has gone, as it goes.
private final class Going: NSObject, URLSessionTaskDelegate {
    private let gone: @Sendable (Double) -> Void
    init(_ gone: @escaping @Sendable (Double) -> Void) { self.gone = gone }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        if totalBytesExpectedToSend > 0 { gone(min(1, Double(totalBytesSent) / Double(totalBytesExpectedToSend))) }
    }
}
#endif

/// A request that's dropped as soon as nobody's waiting for it.
private final class Dropped: @unchecked Sendable {
    private let lock = NSLock()
    private var task: URLSessionDataTask?
    private var gone = false

    func hold(_ task: URLSessionDataTask) {
        let late = lock.withLock {
            self.task = task
            return gone
        }
        if late { task.cancel() }
    }

    func drop() {
        lock.withLock {
            gone = true
            return task
        }?.cancel()
    }
}

/// The network. No Origin header, so the API treats it as an app: a session comes back in the answer, never as cookies.
public struct URLSessionTransport: Transport {
    /// Where the last good copy of what anyone can see is kept (what's for sale, never a member's own), for when there's no
    /// new one; nil keeps none. The device clears it when it's short of room.
    let copies: URLCache?
    /// Told what time it is by every answer (build 25).
    let clock: ServerClock?

    public init(copies: URLCache? = nil, clock: ServerClock? = nil) {
        self.copies = copies
        self.clock = clock
    }

    private static func ready(_ request: APIRequest, seconds: TimeInterval) -> URLRequest {
        var r = URLRequest(url: request.url, timeoutInterval: seconds)
        r.httpMethod = request.method
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token = request.token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let device = request.device { r.setValue(device, forHTTPHeaderField: "X-Device") }
        if let key = request.key { r.setValue(key, forHTTPHeaderField: "X-Device-Key") }
        if let proof = request.proof { r.setValue(proof, forHTTPHeaderField: "X-Device-Proof") }
        if let name = request.name { r.setValue(name, forHTTPHeaderField: APIRequest.nameHeader) }
        if request.body != nil { r.setValue(request.contentType ?? "application/json", forHTTPHeaderField: "Content-Type") }
        return r
    }

    #if !canImport(FoundationNetworking)
    public func send(_ request: APIRequest, gone: @escaping @Sendable (Double) -> Void) async throws -> (Data, Int) {
        let (data, response) = try await URLSession.shared.upload(for: Self.ready(request, seconds: 360), from: request.body ?? Data(), delegate: Going(gone))
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
    #endif

    public func send(_ request: APIRequest) async throws -> (Data, Int) {
        let a = try await answer(request)
        return (a.data, a.status)
    }

    public func answer(_ request: APIRequest) async throws -> APIAnswer {
        var r = Self.ready(request, seconds: request.seconds ?? 20)
        r.httpBody = request.body
        if request.held { r.cachePolicy = .reloadIgnoringLocalCacheData }
        let ready = r, clock = clock, sent = clock?.steady() ?? 0
        // one that's asked for again in a moment anyway is let go of with whatever was asking
        let going = request.once && request.method == "GET" ? Dropped() : nil
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { done in
                let task = URLSession.shared.dataTask(with: ready) { data, response, error in
                    if let error { done.resume(throwing: error); return }
                    let http = response as? HTTPURLResponse
                    var headers: [String: String] = [:]
                    for (k, v) in http?.allHeaderFields ?? [:] {
                        if let k = k as? String, let v = v as? String { headers[k.lowercased()] = v }
                    }
                    clock?.heard(headers, sent: sent)
                    done.resume(returning: APIAnswer(data: data ?? Data(), status: http?.statusCode ?? 0, headers: headers))
                }
                task.resume()
                going?.hold(task)
            }
        } onCancel: { going?.drop() }
    }

    /// When a copy came, beside it.
    private static let keptAt = "X-Kept-At"

    /// (kept under its address alone: how it was asked for makes no difference to what anyone can see)
    private static func key(_ request: APIRequest) -> URLRequest { URLRequest(url: request.url) }

    public func kept(_ request: APIRequest) -> (data: Data, at: Date)? {
        guard let kept = copies?.cachedResponse(for: Self.key(request)), let http = kept.response as? HTTPURLResponse, http.url == request.url,
              let at = http.value(forHTTPHeaderField: Self.keptAt).flatMap(Double.init) else { return nil }
        return (kept.data, Date(timeIntervalSince1970: at))
    }

    public func keep(_ request: APIRequest, _ data: Data, at: Date) {
        guard let copies, let response = HTTPURLResponse(url: request.url, statusCode: 200, httpVersion: "HTTP/1.1",
                                                         headerFields: ["Content-Type": "application/json", "Cache-Control": "max-age=86400",
                                                                        Self.keptAt: String(at.timeIntervalSince1970)]) else { return }
        copies.storeCachedResponse(CachedURLResponse(response: response, data: data), for: Self.key(request))
    }
}

/// The Tyrebiter API: one contract for the website, this app and the Android app. Public reads are cached at the edge
/// (Fastly) for a few seconds and go without a token; a member's own calls send theirs, refreshed once when it's run out.
public struct TyrebiterAPI: Sendable {
    public let site: URL
    let transport: any Transport
    public let auth: Auth
    /// This phone's key for our own sign-in (DeviceKey), sent as X-Device on /api/auth calls, so a phone the member has
    /// logged in on before isn't asked for an emailed code. Nil: none sent.
    public let device: String?
    /// This device's own key, which a session that began here can't be carried on without. Nil: none (the watch, the tests).
    let signer: (any DeviceSigner)?
    /// Asks the member to show it's them again, before something that matters ("fresh"), and says whether they did: then the same call's
    /// made again by itself. Nil: nobody to ask (the watch, the tests), so the refusal's all there is.
    let fresh: (@Sendable () async -> Bool)?
    /// Where a new access token comes from once one's run out (given the one that was refused): the watch asks its iPhone
    /// (WristReply). Nil, as on the iPhone: the API itself, with the refresh token.
    let renew: (@Sendable (String) async -> RefreshAnswer)?
    /// What time it is by the API's clock, as its answers say (the transport tells it).
    public let clock: ServerClock

    public init(site: URL, transport: any Transport = URLSessionTransport(), auth: Auth = Auth(store: MemoryTokenStore()), device: String? = nil,
                clock: ServerClock = ServerClock(), signer: (any DeviceSigner)? = nil, fresh: (@Sendable () async -> Bool)? = nil,
                renew: (@Sendable (String) async -> RefreshAnswer)? = nil) {
        self.site = site
        self.transport = transport
        self.auth = auth
        self.device = device
        self.clock = clock
        self.signer = signer
        self.fresh = fresh
        self.renew = renew
    }

    func url(_ path: String) throws -> URL {
        guard let url = URL(string: site.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else { throw APIError.http(0) }
        return url
    }

    /// A public read: no token, so the edge can keep it. `once`: it's asked for again in a moment anyway (a live price).
    /// `beside`: it isn't what's on the screen (the app's settings, the ads).
    func get(_ path: String, once: Bool = false, beside: Bool = false) async throws -> Data {
        let (data, status) = try await transport.send(APIRequest(method: "GET", url: try url(path), once: once, beside: beside))
        if status == 404 { throw APIError.notFound }
        guard (200..<300).contains(status) else { throw APIError.http(status) }
        return data
    }

    /// One request as it is: what came back, or offline. `once`: nobody pressed it, or it's sent again in a moment anyway.
    func raw(_ method: String, _ path: String, body: JSON?, token: String?, once: Bool = false) async throws -> (Data, Int) {
        try await raw(method, path, data: try body.map(Self.written), contentType: nil, token: token, once: once)
    }

    /// (its keys in order, so the same thing pressed twice is the same to the byte)
    static func written(_ body: JSON) throws -> Data {
        let e = JSONEncoder()
        e.outputFormatting = .sortedKeys
        return try e.encode(body)
    }

    func raw(_ method: String, _ path: String, data: Data?, contentType: String?, token: String?, once: Bool = false, within: Double? = nil,
             proof: String? = nil, gone: (@Sendable (Double) -> Void)? = nil) async throws -> (Data, Int) {
        do {
            let ours = path.hasPrefix("/api/auth/")
            var request = APIRequest(method: method, url: try url(path), token: token, body: data, contentType: contentType,
                                     device: ours ? device : nil, once: once, within: within)
            request.key = ours ? signer?.publicKey : nil
            request.proof = proof
            if let gone { return try await transport.send(request, gone: gone) }
            return try await transport.send(request)
        } catch {
            throw APIFailure.offline
        }
    }

    /// A call as the member signed in (or as nobody when no one is): the answer, or the API's refusal in its words. A
    /// token that's run out is refreshed once and the call made again; a session that's over signs the member out.
    /// `once`: nobody pressed it, or it's asked for again in a moment anyway. `within`: all the seconds there are for it.
    public func call(_ method: String, _ path: String, body: JSON? = nil, once: Bool = false, within: Double? = nil) async throws -> Data {
        try await call(method, path, data: try body.map(Self.written), contentType: nil, once: once, within: within)
    }

    /// A call with a body of its own kind (a photo, as multipart form data), refreshed the same way. `gone`: it's a big one, or
    /// takes the API a while, so it's given minutes, and says how much of it has gone, from 0 to 1. When the API wants something first (a
    /// small sum from a device it doesn't know, or the member to show it's them again), that's seen to and the same call made once more.
    public func call(_ method: String, _ path: String, data body: Data?, contentType: String?, once: Bool = false, within: Double? = nil,
                     gone: (@Sendable (Double) -> Void)? = nil) async throws -> Data {
        do {
            return try await called(method, path, data: body, contentType: contentType, once: once, within: within, gone: gone)
        } catch let f as APIFailure where f.status == 403 {
            if f.code == "puzzle", let puzzle = f.puzzle, case var .object(asked)? = body.flatMap({ try? JSONDecoder().decode(JSON.self, from: $0) }) {
                asked["puzzle"] = await puzzle.solved()
                return try await called(method, path, data: try Self.written(.object(asked)), contentType: contentType, once: once, within: within, gone: gone)
            }
            guard f.code == "fresh", let fresh, await fresh() else { throw f }
            return try await called(method, path, data: body, contentType: contentType, once: once, within: within, gone: gone)
        }
    }

    private func called(_ method: String, _ path: String, data body: Data?, contentType: String?, once: Bool, within: Double?,
                        gone: (@Sendable (Double) -> Void)?) async throws -> Data {
        let token = await auth.access
        var (data, status) = try await raw(method, path, data: body, contentType: contentType, token: token, once: once, within: within, gone: gone)
        if status == 401, let token {
            switch await auth.refresh(failed: token, using: { refresh in await self.renewed(token, refresh) }) {
            case let .fresh(t): (data, status) = try await raw(method, path, data: body, contentType: contentType, token: t.access, once: once, within: within, gone: gone)
            case .signedOut: throw APIFailure.signedOut
            case .offline: throw APIFailure.offline
            }
        }
        guard (200..<300).contains(status) else { throw APIFailure.from(data, status: status) }
        return data
    }

    private func renewed(_ failed: String, _ refresh: String) async -> RefreshAnswer {
        if let renew { return await renew(failed) }
        return await refreshed(refresh)
    }

    /// POST /api/auth/refresh with the refresh token: a new session, signed out, or not now.
    func refreshed(_ refresh: String) async -> RefreshAnswer {
        // one that's tied to this device is never carried on without its proof (the API would end it), so when it can't sign just now it waits
        let proof = signer?.proof(of: refresh)
        if proof == nil, await auth.current?.tied == true { return .offline }
        guard let body = try? Self.written(["refresh_token": .string(refresh)]),
              let (data, status) = try? await raw("POST", "/api/auth/refresh", data: body, contentType: nil, token: nil, proof: proof) else { return .offline }
        if status == 401 { return .signedOut }
        guard (200..<300).contains(status), let tokens = (try? JSONDecoder().decode(SessionAnswer.self, from: data))?.session else { return .offline }
        return .fresh(tokens)
    }

    func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw APIFailure(status: 200, message: APIFailure.fallback)
        }
    }

    public func home() async throws -> Home { try Self.parseHome(try await get("/api/home")) }

    /// One page of results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending").
    public func search(_ query: String, page: Int = 1) async throws -> SearchPage {
        let q = query.trimmingCharacters(in: CharacterSet(charactersIn: "?&"))
        return try JSONDecoder().decode(SearchPage.self, from: try await get("/api/lots/search?\(q.isEmpty ? "" : q + "&")page=\(page)"))
    }

    public func lot(_ id: Int64) async throws -> Listing { try Self.parseListing(try await get("/api/lots/\(id)")) }

    /// A look at a listing counted (POST /api/lots/{id}/view, as the website counts one, for its "40 views"), as the
    /// member when one's logged in, so it's kept in their Recently viewed (migration 122). The count answers the same
    /// either way, so a pass that's run out (by when the API said it would, with half a minute to spare) is refreshed
    /// first. Nothing comes back, and a failure is let go.
    public func countView(_ id: Int64, now: Date = Date()) async {
        if let t = await auth.current, let ends = t.expiresAt, TimeInterval(ends) - 30 <= now.timeIntervalSince1970 {
            _ = await auth.refresh(failed: t.access, using: { refresh in await self.renewed(t.access, refresh) })
        }
        _ = try? await raw("POST", "/api/lots/\(id)/view", data: nil, contentType: nil, token: await auth.access, once: true)
    }

    public static func parseHome(_ data: Data) throws -> Home { try JSONDecoder().decode(Home.self, from: data) }

    /// The listing object carries the page's facts as well as the card's: read both from the same JSON.
    public static func parseListing(_ data: Data) throws -> Listing {
        struct Relist: Decodable { var id: Int64 }
        struct Bundle: Decodable {
            var lot: CardLot
            var photos: [Photo]?
            var seller: SellerCard?
            var similar: [CardLot]?
            var more: [CardLot]?
            var watchers: Int?
            var history: [BidRow]?
            var questions: [AnsweredQuestion]?
            var relist: Relist?
            var finance: FinanceEstimate?
            var spin: ListingSpin?
            var delivery: [DeliveryChoice]?
            var background: Background?
            var ratings: CarRatings?
            var report: Report?
            var inspect: Bool?
            var offers: DealerOffers?
        }
        struct Report: Decodable { var price: Double? }
        struct Facts: Decodable { var lot: ListingFacts }
        struct Trade: Decodable { var lot: ListingTrade }
        struct Video: Decodable { struct Lot: Decodable { var youtube: String? }; var lot: Lot }
        let b = try JSONDecoder().decode(Bundle.self, from: data)
        let f = try JSONDecoder().decode(Facts.self, from: data)
        var listing = Listing(lot: b.lot, facts: f.lot, photos: b.photos ?? [], seller: b.seller, similar: b.similar ?? [], watchers: b.watchers ?? 0)
        listing.trade = (try? JSONDecoder().decode(Trade.self, from: data).lot) ?? ListingTrade()
        listing.history = b.history ?? []
        listing.questions = b.questions ?? []
        listing.relist = b.relist?.id
        listing.finance = b.finance
        listing.more = b.more ?? []
        listing.spin = b.spin.flatMap { $0.urls.isEmpty ? nil : $0 }
        listing.delivery = b.delivery ?? []
        listing.background = b.background
        listing.ratings = b.ratings
        listing.report = b.report?.price.flatMap { $0 > 0 ? $0 : nil }
        listing.inspect = b.inspect ?? false
        listing.offers = b.offers
        // only as YouTube's ids are written (the database keeps nothing else)
        listing.video = (try? JSONDecoder().decode(Video.self, from: data).lot.youtube).flatMap { $0 }.flatMap { $0.range(of: #"^[A-Za-z0-9_-]{11}$"#, options: .regularExpression) != nil ? $0 : nil }
        return listing
    }

    /// A query parameter, encoded the way the website's links are ("hilux under 30k" -> "hilux+under+30k").
    public static func enc(_ s: String) -> String {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._* ")
        return (s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s).replacingOccurrences(of: " ", with: "+")
    }
}
