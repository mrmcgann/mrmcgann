import Foundation

// Dispute reports (migration 96; src/lib/disputes.ts), the website's in the app: the buyer files one when they and the
// seller can't sort out a problem, both add what happened with pictures, and our team steps in if they still can't. The
// words are shared.json's buy.dispute and the lines are held to the website's by tests/fixtures/words/app.json's
// disputeWhen, reasonWhy, disputeFrom, partyName and disputeFacts cases. Pictures are only for the two of them and our team:
// each is asked for with the member's own sign-in and never kept on the phone.

/// A dispute report's words (shared.json buy.dispute): its sentences, its limits, what's wrong with a message before it's
/// sent, each reason (what the buyer picks, a line under it, what the seller's told the buyer says) and how one ended.
public struct DisputeWords: Decodable, Sendable, Hashable {
    public struct Reason: Decodable, Sendable, Hashable {
        public var key: String
        public var label: String
        public var hint: String
        public var said: String
    }

    public struct Outcome: Decodable, Sendable, Hashable {
        public var key: String
        public var label: String
        public var words: String
    }

    public struct Limits: Decodable, Sendable, Hashable {
        public var reportMin: Int
        public var replyMin: Int
        public var max: Int
        public var pictures: Int
        public var pictureBytes: Int
    }

    public var words: [String: String]
    public var limits: Limits
    public var problems: [String: String]
    public var reasons: [Reason]
    public var outcomes: [Outcome]

    enum CodingKeys: String, CodingKey { case words, limits, problems, reasons, outcomes }

    public init(words: [String: String] = [:], problems: [String: String] = [:], reasons: [Reason] = [], outcomes: [Outcome] = []) {
        self.words = words
        limits = Limits(reportMin: 20, replyMin: 2, max: 2000, pictures: 5, pictureBytes: 2_097_152)
        self.problems = problems
        self.reasons = reasons
        self.outcomes = outcomes
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(words: c.or(.words, [:]), problems: c.or(.problems, [:]), reasons: c.or(.reasons, []), outcomes: c.or(.outcomes, []))
        limits = c.or(.limits, limits)
    }

    /// One of the words, its blank filled ("{day}").
    public subscript(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(words[key] ?? "", blanks) }

    /// A reason by its key (anything else is "Something else", the last).
    public func reason(_ key: String?) -> Reason? { reasons.first { $0.key == key } ?? reasons.last }
    public func outcomeWords(_ key: String?) -> String { outcomes.first { $0.key == key }?.words ?? "" }

    /// What's wrong with what's about to be sent (disputeTextProblem()): the report itself says more than a reply has to.
    public func textProblem(_ text: String, first: Bool) -> String? {
        let n = text.replacingOccurrences(of: "[ \\t]+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines).utf16.count
        if n < (first ? limits.reportMin : limits.replyMin) { return problems[first ? "report" : "reply"] }
        return n > limits.max ? problems["long"] : nil
    }
}

/// GET /api/purchases/{id}/dispute: what the buyer can file one about now, or the one that's open already.
public struct DisputeForm: Decodable, Sendable, Equatable {
    /// A reason on the form: open now, or what's stopping it ("from Tuesday 29 December, 7 days after you paid…").
    public struct Reason: Decodable, Sendable, Hashable {
        public var key: String
        public var problem: String?
    }

    public var invoice: String
    public var ref: String
    public var lot: Int64
    public var title: String
    public var quantity: Int
    /// The report that's open about it already.
    public var open: Int64?
    public var reasons: [Reason]

    enum CodingKeys: String, CodingKey { case invoice, ref, lot, title, quantity, open, reasons }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        invoice = c.or(.invoice, "")
        ref = c.or(.ref, "")
        lot = c.or(.lot, 0)
        title = c.or(.title, "")
        quantity = c.or(.quantity, 1)
        open = c.maybe(.open)
        reasons = c.or(.reasons, [])
    }

    /// Why a reason can't be chosen now (nil: it can).
    public func problem(_ key: String) -> String? { reasons.first { $0.key == key }?.problem }
}

/// One thing said on a report: who by, who it's to, and its pictures.
public struct DisputeMessage: Decodable, Sendable, Hashable, Identifiable {
    public struct Picture: Decodable, Sendable, Hashable, Identifiable {
        public var id: Int64
        public var width: Int
        public var height: Int
    }

    public var id: Int64
    public var role: String
    public var to: String
    public var mine: Bool
    public var body: String
    public var at: String
    public var pictures: [Picture]
    /// It reads like a known scam (migration 186).
    public var warning: MessageWarning?

    enum CodingKeys: String, CodingKey { case id, role, to, mine, body, at, pictures, warning }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        role = c.or(.role, "")
        to = c.or(.to, "both")
        mine = c.or(.mine, false)
        body = c.or(.body, "")
        at = c.or(.at, "")
        pictures = c.or(.pictures, [])
        warning = c.maybe(.warning)
    }
}

/// The sale a report's about, as both sides see it.
public struct DisputeSale: Decodable, Sendable, Hashable {
    public var total: Double?
    public var delivery: String?
    public var kind: String?
    public var status: String?
    public var paidAt: String?
    public var buyerSaysPaidAt: String?
    public var sentAt: String?
    public var sentCourier: String?
    public var sentNumber: String?
    public var cancelledBy: String?
    public var sellerRefundedAt: String?

    enum CodingKeys: String, CodingKey {
        case total, delivery, kind, status
        case paidAt = "paid_at", buyerSaysPaidAt = "buyer_says_paid_at", sentAt = "sent_at", sentCourier = "sent_courier", sentNumber = "sent_number"
        case cancelledBy = "cancelled_by", sellerRefundedAt = "seller_refunded_at"
    }

    public init() {}

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        total = c.amount(.total)
        delivery = c.maybe(.delivery)
        kind = c.maybe(.kind)
        status = c.maybe(.status)
        paidAt = c.maybe(.paidAt)
        buyerSaysPaidAt = c.maybe(.buyerSaysPaidAt)
        sentAt = c.maybe(.sentAt)
        sentCourier = c.maybe(.sentCourier)
        sentNumber = c.maybe(.sentNumber)
        cancelledBy = c.maybe(.cancelledBy)
        sellerRefundedAt = c.maybe(.sellerRefundedAt)
    }
}

/// The other person on a report, to get in touch with.
public struct DisputeParty: Decodable, Sendable, Hashable {
    public var name: String?
    public var company: String?
    public var member: String?
    public var mobile: String?
    public var email: String?
}

/// GET /api/disputes/{id}: a report as the buyer or the seller reads it (dispute_view()).
public struct DisputeView: Decodable, Sendable, Equatable {
    public struct Can: Decodable, Sendable, Hashable {
        public var add: Bool
        public var sorted: Bool
    }

    public var id: Int64
    public var invoice: String
    public var ref: String
    public var lot: Int64
    public var title: String
    public var quantity: Int
    /// "buyer" or "seller": which side the reader's on.
    public var role: String
    public var reason: String
    public var status: String
    public var outcome: String?
    public var outcomeNote: String?
    public var createdAt: String
    public var reviewBy: String?
    public var sale: DisputeSale
    public var messages: [DisputeMessage]
    public var seller: DisputeParty?
    public var buyer: DisputeParty?
    public var can: Can

    enum CodingKeys: String, CodingKey {
        case id, invoice, ref, lot, title, quantity, role, reason, status, outcome, sale, messages, seller, buyer, can
        case outcomeNote = "outcome_note", createdAt = "created_at", reviewBy = "review_by"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        invoice = c.or(.invoice, "")
        ref = c.or(.ref, "")
        lot = c.or(.lot, 0)
        title = c.or(.title, "")
        quantity = c.or(.quantity, 1)
        role = c.or(.role, "buyer")
        reason = c.or(.reason, "")
        status = c.or(.status, "open")
        outcome = c.maybe(.outcome)
        outcomeNote = c.maybe(.outcomeNote)
        createdAt = c.or(.createdAt, "")
        reviewBy = c.maybe(.reviewBy)
        sale = c.or(.sale, DisputeSale())
        messages = c.or(.messages, [])
        seller = c.maybe(.seller)
        buyer = c.maybe(.buyer)
        can = c.or(.can, Can(add: false, sorted: false))
    }

    public var isSeller: Bool { role == "seller" }
    public var closed: Bool { status == "closed" }
    /// The other side.
    public var other: DisputeParty? { isSeller ? buyer : seller }
    /// Every picture on it, in the order they were sent.
    public var pictures: [DisputeMessage.Picture] { messages.flatMap(\.pictures) }
}

/// A report filed or added to: which it is, and a picture that couldn't be kept (in words; everything else was).
public struct DisputeSent: Decodable, Sendable, Equatable {
    public var id: Int64
    public var pictures: String?

    enum CodingKeys: String, CodingKey { case id, pictures }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        pictures = c.maybe(.pictures)
    }
}

extension Words {
    /// When something was said, on Brisbane's clock: "22 December, 9:14 am" (disputeWhen()).
    public static func disputeWhen(_ iso: String?) -> String {
        guard let t = instant(iso) else { return "" }
        let p = parts(t)
        return "\(p.day ?? 1) \(months[(p.month ?? 1) - 1]), \(clock(p))"
    }

    /// Why a reason can't be chosen yet, as a sentence (reasonWhy()).
    public static func reasonWhy(_ problem: String?) -> String {
        let p = (problem ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let last = p.last else { return "" }
        return p.prefix(1).uppercased() + p.dropFirst() + (".!?".contains(last) ? "" : ".")
    }

    /// Who said something, to the person reading it: "You", "The seller"; and which side our team wrote to, when it was only
    /// one: "Tyrebiter (to the buyer only)" (disputeFrom()).
    public static func disputeFrom(role: String, to: String?, mine: Bool, words w: DisputeWords) -> String {
        let who = mine ? w["you"] : role == "buyer" ? w["buyer"] : role == "seller" ? w["seller"] : w["us"]
        let only = role != "staff" ? "" : to == "buyer" ? w["toBuyer"] : to == "seller" ? w["toSeller"] : ""
        return only.isEmpty ? who : "\(who) (\(only))"
    }

    /// The other person: their business with their name, or their name (partyName()).
    public static func partyName(_ p: DisputeParty?) -> String {
        let name = p?.name ?? "", company = p?.company ?? ""
        return company.isEmpty ? name : company + (name.isEmpty ? "" : " (\(name))")
    }

    /// The sale as a report shows it, each a label and what it says (disputeFacts()).
    public static func disputeFacts(_ s: DisputeSale, seller: Bool, words w: DisputeWords) -> [(label: String, says: String)] {
        func at(_ iso: String?) -> String {
            let said = disputeWhen(iso)
            return said.isEmpty ? "–" : said
        }
        let delivery = s.delivery ?? ""
        var out = [(label: w["total"], says: moneyAuto(s.total ?? 0) + (delivery.isEmpty ? "" : " · \(delivery)")), (label: w["paid"], says: at(s.paidAt ?? s.buyerSaysPaidAt))]
        if let kind = s.kind, !kind.isEmpty, kind != "pickup" {
            let how = trackingLine(courier: s.sentCourier, number: s.sentNumber)
            out.append((label: w["sent"], says: s.sentAt == nil ? w["notSent"] : at(s.sentAt) + (how.map { " · \($0)" } ?? "")))
        }
        if s.status == "cancelled" {
            out.append((label: w["cancelled"], says: cancelledLine(day: nil, by: s.cancelledBy, seller: seller)))
            out.append((label: w["refunded"], says: at(s.sellerRefundedAt)))
        }
        return out
    }
}

// MARK: the calls

extension TyrebiterAPI {
    public func disputeForm(_ invoiceId: String) async throws -> DisputeForm {
        try decode(DisputeForm.self, try await call("GET", "/api/purchases/\(invoiceId)/dispute"))
    }

    public func dispute(_ id: Int64) async throws -> DisputeView { try decode(DisputeView.self, try await call("GET", "/api/disputes/\(id)")) }

    private func send(_ path: String, _ fields: [(String, String)], _ pictures: [Data]) async throws -> DisputeSent {
        let form = Multipart(fields: fields, files: pictures.enumerated().map { Multipart.File(name: "picture", filename: "picture-\($0 + 1).jpg", data: $1) })
        return try decode(DisputeSent.self, try await call("POST", path, data: form.body, contentType: form.contentType))
    }

    /// Files one: the seller's told, and answers on it. The pictures are JPEGs the app has redrawn, so where and when they
    /// were taken stays on the phone.
    public func fileDispute(_ invoiceId: String, reason: String, body: String, pictures: [Data]) async throws -> DisputeSent {
        try await send("/api/disputes", [("invoiceId", invoiceId), ("reason", reason), ("body", body)], pictures)
    }

    /// Adds to one that's open.
    public func addToDispute(_ id: Int64, body: String, pictures: [Data]) async throws -> DisputeSent {
        try await send("/api/disputes/\(id)", [("op", "add"), ("body", body)], pictures)
    }

    /// The buyer closes theirs: it's been sorted out.
    public func closeDispute(_ id: Int64) async throws { _ = try await call("POST", "/api/disputes/\(id)", body: ["op": "sorted"]) }

    /// A picture on a report: only the two of them and our team are ever sent it.
    public func disputePicture(_ id: Int64, _ picture: Int64) async throws -> Data { try await call("GET", "/api/disputes/\(id)/pictures/\(picture)") }
}
