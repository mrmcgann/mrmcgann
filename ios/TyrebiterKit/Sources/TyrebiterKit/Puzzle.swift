import Foundation

/// A small sum for a device we don't know to do before it logs in, joins or asks for a new password, and only while somebody's trying
/// passwords here by the thousand (src/lib/puzzle.ts; held to it by tests/fixtures/words/app.json): find a number so that the SHA-256 of
/// "<id>.<number>" starts with so many zero bits. Nobody's asked to do anything, and no other company's told who they are.
public struct Puzzle: Sendable, Equatable {
    public var id: String
    public var bits: Int
    /// As the API sent it: it goes back with the answer.
    var asked: JSON

    /// The API's puzzle ({ id, bits, until, sig }), or nil.
    public init?(_ json: JSON?) {
        guard let json, let id = json["id"]?.string, let bits = json["bits"]?.number, (1...26).contains(bits), id.utf8.count <= 32, json["sig"]?.string != nil else { return nil }
        self.id = id
        self.bits = Int(bits)
        asked = json
    }

    init(id: String, bits: Int) {
        self.id = id
        self.bits = bits
        asked = .object([:])
    }

    func right(_ n: Int) -> Bool { Sha.start("\(id).\(n)") >> (32 - UInt32(bits)) == 0 }

    /// The answer, looked for a little at a time so everything else has its turn.
    public func solved() async -> JSON {
        var n = 0
        while !right(n) {
            n += 1
            if n % 20_000 == 0 { await Task.yield() }
        }
        guard case var .object(o) = asked else { return asked }
        o["n"] = .number(Double(n))
        return .object(o)
    }
}

/// The first 32 bits of the SHA-256 of a short piece of plain text (55 letters at most: one block).
enum Sha {
    private static let k: [UInt32] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
        0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
        0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
        0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]

    static func start(_ text: String) -> UInt32 {
        let bytes = Array(text.utf8)
        guard bytes.count <= 55 else { return .max }
        var w = [UInt32](repeating: 0, count: 64)
        for (i, b) in bytes.enumerated() { w[i / 4] |= UInt32(b) << UInt32(24 - 8 * (i % 4)) }
        w[bytes.count / 4] |= 0x80 << UInt32(24 - 8 * (bytes.count % 4))
        w[15] = UInt32(bytes.count * 8)
        func turn(_ x: UInt32, _ n: UInt32) -> UInt32 { (x >> n) | (x << (32 - n)) }
        for i in 16..<64 {
            let x = w[i - 15], y = w[i - 2]
            let s0 = turn(x, 7) ^ turn(x, 18) ^ (x >> 3), s1 = turn(y, 17) ^ turn(y, 19) ^ (y >> 10)
            w[i] = w[i - 16] &+ s0 &+ w[i - 7] &+ s1
        }
        var a: UInt32 = 0x6a09e667, b: UInt32 = 0xbb67ae85, c: UInt32 = 0x3c6ef372, d: UInt32 = 0xa54ff53a
        var e: UInt32 = 0x510e527f, f: UInt32 = 0x9b05688c, g: UInt32 = 0x1f83d9ab, h: UInt32 = 0x5be0cd19
        for i in 0..<64 {
            let s1 = turn(e, 6) ^ turn(e, 11) ^ turn(e, 25), pick = (e & f) ^ (~e & g)
            let t1 = h &+ s1 &+ pick &+ k[i] &+ w[i]
            let s0 = turn(a, 2) ^ turn(a, 13) ^ turn(a, 22), most = (a & b) ^ (a & c) ^ (b & c)
            let t2 = s0 &+ most
            h = g
            g = f
            f = e
            e = d &+ t1
            d = c
            c = b
            b = a
            a = t1 &+ t2
        }
        return a &+ 0x6a09e667
    }
}
