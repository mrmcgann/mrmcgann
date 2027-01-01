import Foundation
#if canImport(CryptoKit) && canImport(Security)
import CryptoKit
import Security
#endif

/// This device's own key, which signs each time a session's carried on (X-Device-Key and X-Device-Proof, on /api/auth calls only). Kept
/// where it can't be copied from, so a session copied off the device is no use anywhere else: the API ends it.
public protocol DeviceSigner: Sendable {
    /// Its public half, as the API reads it (SubjectPublicKeyInfo, base64). Nil: this device can't keep one, and none's asked for.
    var publicKey: String? { get }
    /// The text signed (ECDSA with SHA-256, DER), base64. Nil when it can't be just now.
    func sign(_ text: String) -> String?
}

extension DeviceSigner {
    /// What's signed to carry a session on: its refresh token, which is only ever good once.
    func proof(of refresh: String) -> String? { sign("tyrebiter refresh " + refresh) }
}

#if canImport(CryptoKit) && canImport(Security)
/// The key in the Secure Enclave (made there the first time, and never anywhere else), or, on the few things without one (the
/// simulator), in the Keychain. It can be used once the device has been unlocked since it was started, as the session can, and it's
/// never in a backup or on another device.
public final class EnclaveSigner: DeviceSigner, @unchecked Sendable {
    private enum Key {
        case enclave(SecureEnclave.P256.Signing.PrivateKey)
        case plain(P256.Signing.PrivateKey)

        var spki: Data {
            switch self {
            case let .enclave(k): k.publicKey.derRepresentation
            case let .plain(k): k.publicKey.derRepresentation
            }
        }

        func sign(_ data: Data) throws -> Data {
            switch self {
            case let .enclave(k): try k.signature(for: data).derRepresentation
            case let .plain(k): try k.signature(for: data).derRepresentation
            }
        }
    }

    private let service: String
    private let lock = NSLock()
    private var found: Key?

    public init(service: String = "au.com.tyrebiter.app.device-key") { self.service = service }

    public var publicKey: String? { key()?.spki.base64EncodedString() }

    public func sign(_ text: String) -> String? { (try? key()?.sign(Data(text.utf8)))?.base64EncodedString() }

    private func item(_ kind: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: kind]
    }

    private func key() -> Key? {
        lock.withLock {
            if let found { return found }
            for kind in ["enclave", "plain"] {
                var query = item(kind)
                query[kSecReturnData as String] = true
                query[kSecMatchLimit as String] = kSecMatchLimitOne
                var out: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &out)
                if status == errSecItemNotFound { continue }
                // (there may be one that can't be read just now: never a second one in its place)
                guard status == errSecSuccess, let data = out as? Data else { return nil }
                if kind == "enclave", let k = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: data) { found = .enclave(k) }
                if kind == "plain", let k = try? P256.Signing.PrivateKey(rawRepresentation: data) { found = .plain(k) }
                if let found { return found }
            }
            found = make()
            return found
        }
    }

    /// A new one, kept before it's ever used: one that couldn't be found again would log them out the next time.
    private func make() -> Key? {
        if SecureEnclave.isAvailable,
           let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, .privateKeyUsage, nil),
           let k = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: access) {
            return keep(k.dataRepresentation, "enclave") ? .enclave(k) : nil
        }
        let k = P256.Signing.PrivateKey()
        return keep(k.rawRepresentation, "plain") ? .plain(k) : nil
    }

    private func keep(_ data: Data, _ kind: String) -> Bool {
        var add = item(kind)
        SecItemDelete(add as CFDictionary)
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
}
#endif
