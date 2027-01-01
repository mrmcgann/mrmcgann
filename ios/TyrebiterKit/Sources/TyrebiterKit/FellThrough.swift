import Foundation

// A sale that falls through, the reference site's way (migration 142; src/lib/fellThrough.ts): the seller tells us, the buyer is
// asked to confirm, and before it's paid it's cancelled if they agree or don't answer within 3 days; our team decides
// only when they don't agree. And the member's refunds of our fees, on the Balance page (src/lib/refunds.ts). The words
// are shared.json's ("mine" → "fellThrough", "buy" → "fellThrough", "balance" → "refunds"), their blanks filled once
// each as the website fills them; the lines are held to the website's by tests/fixtures/words/app.json's brisbaneWhen,
// fellThroughSellerLine, fellThroughBuyerLines, fellThroughCancelledLine, fellThroughChoices, fellThroughNoteProblem and
// refundLines cases.

/// failed_sale_view(): the latest time the seller told us a sale isn't going ahead (the buyer's own words are theirs
/// and ours: never the seller's).
public struct FellThroughView: Decodable, Sendable, Hashable {
    public var id: Int64
    public var reason: String
    public var note: String?
    /// open, approved (cancelled), rejected (the sale stands) or withdrawn; and how it ended: agreed, no_answer, closed,
    /// staff, withdrawn or paid (the seller confirmed the payment).
    public var status: String
    public var how: String?
    public var at: String?
    /// Whether the buyer had paid when the seller told us; when it's cancelled if the buyer doesn't answer (unpaid).
    public var paid: Bool
    public var autoAt: String?
    /// The buyer's answer (agreed, going_ahead), when, and their words (the buyer's own only).
    public var answer: String?
    public var answeredAt: String?
    public var answerNote: String?
    /// When a paid one the buyer hasn't confirmed becomes our team's; our team's decision and its words; the free relist.
    public var staffAt: String?
    public var decidedAt: String?
    public var decisionNote: String?
    public var relist: Int64?

    /// Waiting on the buyer, or on our team.
    public var isOpen: Bool { status == "open" }

    enum CodingKeys: String, CodingKey {
        case id, reason, note, status, how, at, paid, answer, relist
        case autoAt = "auto_at", answeredAt = "answered_at", answerNote = "answer_note", staffAt = "staff_at"
        case decidedAt = "decided_at", decisionNote = "decision_note"
    }

    public init(id: Int64 = 0, reason: String, note: String? = nil, status: String, how: String? = nil, at: String? = nil, paid: Bool = false,
                autoAt: String? = nil, answer: String? = nil, answeredAt: String? = nil, answerNote: String? = nil, staffAt: String? = nil,
                decidedAt: String? = nil, decisionNote: String? = nil, relist: Int64? = nil) {
        self.id = id; self.reason = reason; self.note = note; self.status = status; self.how = how; self.at = at; self.paid = paid
        self.autoAt = autoAt; self.answer = answer; self.answeredAt = answeredAt; self.answerNote = answerNote; self.staffAt = staffAt
        self.decidedAt = decidedAt; self.decisionNote = decisionNote; self.relist = relist
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = Int64(c.amount(.id) ?? 0)
        reason = c.or(.reason, "")
        note = c.maybe(.note)
        status = c.or(.status, "")
        how = c.maybe(.how)
        at = c.maybe(.at)
        paid = c.or(.paid, false)
        autoAt = c.maybe(.autoAt)
        answer = c.maybe(.answer)
        answeredAt = c.maybe(.answeredAt)
        answerNote = c.maybe(.answerNote)
        staffAt = c.maybe(.staffAt)
        decidedAt = c.maybe(.decidedAt)
        decisionNote = c.maybe(.decisionNote)
        relist = c.amount(.relist).map { Int64($0) }
    }
}

/// failed_sale_options(): what the seller can tell us now, each reason with the moment it can be chosen from (nil: now);
/// none past the 45 days (late). Nil itself when there's nothing to tell us (cancelled, or told already).
public struct FellThroughOptions: Decodable, Sendable, Hashable {
    public struct Reason: Decodable, Sendable, Hashable {
        public var reason: String
        public var from: String?

        enum CodingKeys: String, CodingKey { case reason, from }

        public init(reason: String, from: String? = nil) { self.reason = reason; self.from = from }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            reason = c.or(.reason, "")
            from = c.maybe(.from)
        }
    }

    public var until: String?
    public var late: Bool
    public var paid: Bool
    public var reasons: [Reason]

    enum CodingKeys: String, CodingKey { case until, late, paid, reasons }

    public init(until: String? = nil, late: Bool = false, paid: Bool = false, reasons: [Reason] = []) {
        self.until = until; self.late = late; self.paid = paid; self.reasons = reasons
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        until = c.maybe(.until)
        late = c.or(.late, false)
        paid = c.or(.paid, false)
        reasons = c.or(.reasons, [])
    }

    /// Something can be told now.
    public var canTell: Bool { !late && !reasons.isEmpty }
}

/// The buyer's lines (fellThroughBuyerLines()): what the seller says and what happens, and whether their answer's wanted.
public struct FellThroughBuyerLines: Sendable, Hashable {
    public var title: String
    public var lines: [String]
    public var ask: Bool

    public init(title: String, lines: [String], ask: Bool) { self.title = title; self.lines = lines; self.ask = ask }
}

/// One of the seller's choices (fellThroughChoices()): its label, and from when it can be chosen ("From 1:27am on …").
public struct FellThroughChoice: Sendable, Hashable {
    public var reason: String
    public var label: String
    public var from: String?

    public init(reason: String, label: String, from: String?) { self.reason = reason; self.label = label; self.from = from }
}

public enum FellThrough {
    /// failed_sale_limits(): the buyer's 3 days to answer, the 45 days to tell us in, a note's length, and the few words
    /// a buyer still wanting it gives (held to shared.json's by the tests).
    public static let answerDays = 3
    public static let applyDays = 45
    public static let noteMax = 1000
    public static let answerMin = 5

    /// A moment as the database's notices say it (brisbaneWhen()): "1:27am on Tuesday 29 December" on Brisbane's clock
    /// (which has no daylight saving); "" for nothing.
    public static func when(_ iso: String?) -> String {
        guard let at = Words.instant(iso), let zone = TimeZone(secondsFromGMT: 10 * 3_600) else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let p = cal.dateComponents([.year, .month, .day, .hour, .minute], from: at)
        guard let y = p.year, let mo = p.month, let d = p.day, let h = p.hour, let mi = p.minute else { return "" }
        let day = Words.enquiryDay(String(format: "%04d-%02d-%02d", y, mo, d))
        return "\(h % 12 == 0 ? 12 : h % 12):\(String(format: "%02d", mi))\(h < 12 ? "am" : "pm") on \(day)"
    }

    /// Someone's words ending a sentence: as they wrote them, with a full stop if they didn't end with one (ended()).
    public static func ended(_ note: String) -> String {
        guard let last = note.last, ".!?".contains(last) else { return note + "." }
        return note
    }

    /// Our team's answer, with what they said (or a full stop).
    private static func stands(_ lead: String, _ note: String?) -> String {
        guard let note, !note.isEmpty else { return lead + "." }
        return "\(lead): \(ended(note))"
    }

    /// The seller's line for where it's up to (fellThroughSellerLine(); `words`: MineWords.fellThrough). Nil once it's
    /// cancelled (the cancelled sale says how), or closed because the seller confirmed the payment.
    public static func sellerLine(_ v: FellThroughView?, now: Date = Date(), words w: WordSet) -> String? {
        guard let v, v.how != "paid" else { return nil }
        if v.status == "rejected" { return stands(w["stands"], v.decisionNote) }
        if v.status == "withdrawn" { return w["withdrawn"] }
        if v.status != "open" { return nil }
        if v.answer == "going_ahead" { return w["goingAhead"] }
        if let auto = v.autoAt, !auto.isEmpty { return Words.fill(w["waiting"], ["when": when(auto)]) }
        if let staff = Words.instant(v.staffAt), staff <= now { return w["staff"] }
        return w["waitingPaid"]
    }

    /// The buyer's lines (fellThroughBuyerLines(); `words`: BuyWords.fellThrough): what the seller says and what happens
    /// next while it's waiting on them, or how it ended. Nil once it's cancelled, or closed by the payment.
    public static func buyerLines(_ v: FellThroughView?, total: Double, now: Date = Date(), words w: WordSet) -> FellThroughBuyerLines? {
        guard let v, v.how != "paid" else { return nil }
        let title = v.reason == "agreed" ? w["titleAgreed"] : w["title"]
        if v.status == "rejected" { return FellThroughBuyerLines(title: title, lines: [stands(w["stands"], v.decisionNote)], ask: false) }
        if v.status == "withdrawn" { return FellThroughBuyerLines(title: title, lines: [w["withdrawn"]], ask: false) }
        if v.status != "open" { return nil }
        if v.answer == "going_ahead" { return FellThroughBuyerLines(title: title, lines: [w["answered"]], ask: false) }
        let said = w.map("said")
        var lines = [said[v.reason] ?? said["other"] ?? ""]
        if let note = v.note, !note.isEmpty { lines.append(Words.fill(w["theySay"], ["note": ended(note)])) }
        if v.paid {
            lines.append(Words.fill(w["paid"], ["money": Words.moneyAuto(total)]))
            if let staff = Words.instant(v.staffAt), staff <= now { lines.append(w["staff"]) }
        } else {
            lines.append(Words.fill(w["unpaid"], ["when": when(v.autoAt)]))
        }
        return FellThroughBuyerLines(title: title, lines: lines, ask: true)
    }

    /// How a sale that fell through was cancelled, on its day (fellThroughCancelledLine(); `words`: the seller's or the
    /// buyer's). Nil when it wasn't cancelled this way (Words.cancelledLine says the rest).
    public static func cancelledLine(_ v: FellThroughView?, day: String?, seller: Bool, words w: WordSet) -> String? {
        guard let v, v.status == "approved" else { return nil }
        let d = Words.enquiryDay(day ?? "")
        let blanks = ["on": d.isEmpty ? "" : " on \(d)", "days": "\(answerDays)"]
        if v.how == "agreed" { return Words.fill(w["doneAgreed"], blanks) }
        if v.how == "no_answer" { return Words.fill(w["doneNoAnswer"], blanks) }
        if v.how == "closed" && seller { return Words.fill(w["doneClosed"], blanks) }
        return stands(Words.fill(w["doneStaff"], blanks), v.decisionNote)
    }

    /// The seller's choices (fellThroughChoices()): each reason that can be chosen, with its label, and for one not open
    /// yet, from when (`words`: MineWords.fellThrough).
    public static func choices(_ o: FellThroughOptions?, labels: [Choice<String>], words w: WordSet) -> [FellThroughChoice] {
        (o?.reasons ?? []).map { r in
            FellThroughChoice(reason: r.reason, label: labels.first { $0.value == r.reason }?.label ?? r.reason,
                              from: r.from.flatMap { $0.isEmpty ? nil : Words.fill(w["from"], ["when": when($0)]) })
        }
    }

    /// Whether a note can be sent (fellThroughNoteProblem(); a buyer still wanting it gives a few words): in words, or
    /// nil (`words`: BuyWords.fellThrough).
    public static func noteProblem(_ note: String, min: Int = 0, words w: WordSet) -> String? {
        let n = note.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count
        if n > noteMax { return Words.fill(w["long"], ["max": grouped(noteMax)]) }
        if n < min { return w["short"] }
        return nil
    }

    /// "1,000": a whole number as en-AU writes it.
    static func grouped(_ n: Int) -> String {
        let digits = Array(String(n))
        var out = ""
        for (i, ch) in digits.enumerated() {
            if i > 0 && (digits.count - i) % 3 == 0 { out += "," }
            out.append(ch)
        }
        return out
    }
}

/// fee_refund_doc(): one of the member's refunds of our fees (GET /api/refunds), as the Balance page shows it.
public struct FeeRefund: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var kind: String
    public var what: String
    public var ref: String?
    public var amount: Double
    public var gst: Double
    /// Where it went: "balance", "card" or "account" (the monthly invoice); pending (on its way to a card), done or failed.
    public var to: String
    public var why: String
    public var status: String
    public var at: String?
    public var lot: Int64?
    /// Where it's written down: its adjustment note ("AN-00018"), the month's GST receipt ("2026-12"), or the monthly
    /// invoice ("INV-00012").
    public var note: String?
    public var receipt: String?
    public var invoice: String?

    enum CodingKeys: String, CodingKey { case id, kind, what, ref, amount, gst, to, why, status, at, lot, note, receipt, invoice }

    public init(id: Int64 = 0, kind: String = "", what: String = "", ref: String? = nil, amount: Double = 0, gst: Double = 0, to: String, why: String = "",
                status: String, at: String? = nil, lot: Int64? = nil, note: String? = nil, receipt: String? = nil, invoice: String? = nil) {
        self.id = id; self.kind = kind; self.what = what; self.ref = ref; self.amount = amount; self.gst = gst; self.to = to; self.why = why
        self.status = status; self.at = at; self.lot = lot; self.note = note; self.receipt = receipt; self.invoice = invoice
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = Int64(c.amount(.id) ?? 0)
        kind = c.or(.kind, "")
        what = c.or(.what, "")
        ref = c.maybe(.ref)
        amount = c.amount(.amount) ?? 0
        gst = c.amount(.gst) ?? 0
        to = c.or(.to, "balance")
        why = c.or(.why, "")
        status = c.or(.status, "done")
        at = c.maybe(.at)
        lot = c.amount(.lot).map { Int64($0) }
        note = c.maybe(.note)
        receipt = c.maybe(.receipt)
        invoice = c.maybe(.invoice)
    }
}

/// Where a refund's written down, as the Balance page links it: its adjustment note, the month's GST receipt, or the
/// monthly invoice.
public struct RefundPaper: Sendable, Hashable {
    public var kind: String
    public var label: String

    public init(kind: String, label: String) { self.kind = kind; self.label = label }
}

public enum Refunds {
    /// Where a member's refund went (refundWhere(); `words`: BalanceWords.refunds).
    public static func whereLine(to: String, status: String, words w: WordSet) -> String {
        if status == "failed" { return w["failed"] }
        if to == "card" && status == "pending" { return w["pending"] }
        let places = w.map("to")
        return places[to] ?? places["balance"] ?? ""
    }

    /// Where it's written down (refundPaper()), or nil for none yet.
    public static func paper(note: String?, receipt: String?, invoice: String?, words w: WordSet) -> RefundPaper? {
        if let note, !note.isEmpty { return RefundPaper(kind: "note", label: Words.fill(w["note"], ["number": note])) }
        if let receipt, !receipt.isEmpty { return RefundPaper(kind: "receipt", label: Words.fill(w["receipt"], ["month": Words.gstMonthName(receipt)])) }
        if let invoice, !invoice.isEmpty { return RefundPaper(kind: "invoice", label: Words.fill(w["invoice"], ["number": invoice])) }
        return nil
    }

    /// Why, as the member's told (refundWhy()): their words with a full stop.
    public static func why(_ why: String, words w: WordSet) -> String { Words.fill(w["why"], ["why": FellThrough.ended(why)]) }
}

/// A cash-out that isn't paid the next business day (src/lib/cashout.ts; held by app.json's cashoutLines cases).
public enum Cashout {
    /// The lines under one that's on its way (cashoutLines(); `words`: BalanceWords.cashout): none, for most of them.
    public static func lines(waitUntil: String?, why: String?, held: Bool, now: Date = Date(), words w: WordSet) -> [String] {
        var out: [String] = []
        if held { out.append(w["held"]) }
        if let waitUntil, let until = Words.instant(waitUntil), until > now {
            let reasons = w.map("why")
            out.append(Words.fill(w["wait"], ["when": FellThrough.when(waitUntil), "why": reasons[why ?? "other"] ?? reasons["other"] ?? ""]))
        }
        return out
    }
}

extension TyrebiterAPI {
    /// It's going ahead after all: what the seller told us is withdrawn, and the buyer's told the sale stands.
    public func withdrawFellThrough(problemId: Int64) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "withdraw", "problemId": .number(Double(problemId))])
    }

    /// The buyer answers the seller who told us the sale isn't going ahead: agreed (it's cancelled straight away), or it's
    /// going ahead, in a few words for our team.
    public func answerFellThrough(problemId: Int64, agree: Bool, note: String) async throws {
        _ = try await call("POST", "/api/purchase", body: ["action": "answer", "problemId": .number(Double(problemId)), "agree": .bool(agree), "note": .string(note)])
    }

    /// The member's refunds of our fees, newest first.
    public func refunds() async throws -> [FeeRefund] {
        try decode(RefundList.self, try await call("GET", "/api/refunds")).refunds
    }
}

/// GET /api/refunds' answer.
struct RefundList: Decodable {
    var refunds: [FeeRefund]

    enum CodingKeys: String, CodingKey { case refunds }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        refunds = c.or(.refunds, [])
    }
}
