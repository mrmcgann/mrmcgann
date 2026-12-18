import Foundation

/// A JSON value, for what the app sends the API (a member's details, a top-up) and the answers it keeps as they are
/// (a saved search's filters, the balance's settings). Written with literals: `["email": "tia@example.com", "terms": true]`.
public enum JSON: Sendable, Equatable, Hashable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSON])
    case object([String: JSON])

    public subscript(key: String) -> JSON? {
        if case let .object(o) = self { return o[key] }
        return nil
    }

    public var string: String? {
        if case let .string(s) = self { return s }
        return nil
    }

    public var number: Double? {
        if case let .number(n) = self { return n }
        return nil
    }

    public var bool: Bool? {
        if case let .bool(b) = self { return b }
        return nil
    }

    public var isNull: Bool { self == .null }

    /// Number(v) as JavaScript reads it: a number, a string of one ("12.5", " 7 ", ""), true and false, or null (0);
    /// NaN for anything else.
    public var jsNumber: Double {
        switch self {
        case .null: return 0
        case let .bool(b): return b ? 1 : 0
        case let .number(n): return n
        case let .string(s):
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if t.isEmpty { return 0 }
            return Double(t) ?? .nan
        case .array, .object: return .nan
        }
    }

    /// String(v) as JavaScript writes a value in a link ("12", "12.5", "true", "Toyota").
    public var jsString: String {
        switch self {
        case .null: return "null"
        case let .bool(b): return b ? "true" : "false"
        case let .number(n): return Words.plain(n)
        case let .string(s): return s
        case .array, .object: return ""
        }
    }
}

extension JSON: Codable {
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSON].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSON].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case let .bool(b): try c.encode(b)
        case let .number(n):
            // whole numbers as whole numbers (12, not 12.0), as JavaScript writes them
            if n.rounded() == n, n.magnitude < 9_007_199_254_740_992 { try c.encode(Int64(n)) } else { try c.encode(n) }
        case let .string(s): try c.encode(s)
        case let .array(a): try c.encode(a)
        case let .object(o): try c.encode(o)
        }
    }
}

extension JSON: ExpressibleByNilLiteral, ExpressibleByBooleanLiteral, ExpressibleByIntegerLiteral, ExpressibleByFloatLiteral,
    ExpressibleByStringLiteral, ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral {
    public init(nilLiteral: ()) { self = .null }
    public init(booleanLiteral value: Bool) { self = .bool(value) }
    public init(integerLiteral value: Int) { self = .number(Double(value)) }
    public init(floatLiteral value: Double) { self = .number(value) }
    public init(stringLiteral value: String) { self = .string(value) }
    public init(arrayLiteral elements: JSON...) { self = .array(elements) }
    public init(dictionaryLiteral elements: (String, JSON)...) { self = .object(Dictionary(elements, uniquingKeysWith: { _, last in last })) }
}

extension JSON {
    /// A value or null.
    public static func of(_ s: String?) -> JSON { s.map(JSON.string) ?? .null }
    public static func of(_ n: Double?) -> JSON { n.map(JSON.number) ?? .null }
    public static func of(_ n: Int?) -> JSON { n.map { .number(Double($0)) } ?? .null }
}

/// Reading the API's answers kindly: a field that's missing, null or of another kind takes its default, so a new field
/// or a null never stops a screen showing.
extension KeyedDecodingContainer {
    func maybe<T: Decodable>(_ key: Key) -> T? { (try? decodeIfPresent(T.self, forKey: key)) ?? nil }

    func or<T: Decodable>(_ key: Key, _ fallback: T) -> T { maybe(key) ?? fallback }

    /// A number the database may send as a number or as text ("20.00").
    func amount(_ key: Key) -> Double? {
        if let n: Double = maybe(key) { return n }
        if let s: String = maybe(key) { return Double(s.trimmingCharacters(in: .whitespaces)) }
        return nil
    }
}
