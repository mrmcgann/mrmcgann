import ImageIO
import PhotosUI
import SwiftUI
import TyrebiterKit
import UIKit

// Adding a listing's inside in the app (build 17; register section 121): a photo from a 360° camera, chosen from this device,
// made ready here and faced the way it's to start, then sent. The website's InsideMaker, in its words.

/// A 360° photo ready to send: its two pictures, and as it's looked round here.
struct Panorama: Sendable {
    /// Why a photo can't be the inside: the key of its words (notPanorama, tooSmall, tooBig, unreadable).
    struct Problem: Error { let key: String }

    let large: Data
    let small: Data
    let picture: InsidePicture

    /// A photo made ready (the website's insidePictures()): checked, and drawn afresh at the two sizes every inside is, with
    /// nothing in either but the picture. However big the camera made it, it's read no bigger than it's kept.
    static func made(from photo: Data, _ m: InsideMaking) throws -> Panorama {
        guard let source = CGImageSourceCreateWithData(photo as CFData, nil), let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = facts[kCGImagePropertyPixelWidth] as? Int, let height = facts[kCGImagePropertyPixelHeight] as? Int else { throw Problem(key: "unreadable") }
        if let key = m.problem(width: width, height: height) { throw Problem(key: key) }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: m.width]
        guard let read = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary), let whole = drawn(read, m.width, m.height),
              let less = drawn(whole, m.smallWidth, m.smallHeight) else { throw Problem(key: "unreadable") }
        guard let large = jpeg(whole, m.qualities, m.largeBytes), let small = jpeg(less, m.qualities, m.smallBytes) else { throw Problem(key: "tooBig") }
        return Panorama(large: large, small: small, picture: InsidePicture(image: whole))
    }

    private static func drawn(_ image: CGImage, _ width: Int, _ height: Int) -> CGImage? {
        guard let colours = CGColorSpace(name: CGColorSpace.sRGB),
              let page = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: colours, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        page.interpolationQuality = .high
        page.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return page.makeImage()
    }

    /// A JPEG small enough to send, at the best of the qualities that is, or nil when none are.
    private static func jpeg(_ image: CGImage, _ qualities: [Double], _ most: Int) -> Data? {
        let picture = UIImage(cgImage: image)
        for quality in qualities {
            if let made = picture.jpegData(compressionQuality: quality), made.count <= most { return made }
        }
        return nil
    }
}

/// What the maker's doing: the photo that's been chosen, which way it starts facing, and how much of it has gone.
@MainActor
@Observable
private final class InsideMakerModel {
    private(set) var photo: Panorama?
    private(set) var looking = InsideLooking()
    private(set) var reading = false
    /// How much has gone while it's being sent, from 0 to 1.
    private(set) var sent: Double?
    private(set) var heading = 0
    /// They've said which way it starts facing.
    private(set) var set = false
    var error: String?

    func choose(_ item: PhotosPickerItem, _ w: SpinMakeWords) async {
        reading = true
        error = nil
        photo = nil
        do {
            guard let data = try? await item.loadTransferable(type: Data.self) else { throw Panorama.Problem(key: "unreadable") }
            let making = w.inside
            let made = try await Task.detached(priority: .userInitiated) { try Panorama.made(from: data, making) }.value
            photo = made
            looking = InsideLooking(made.picture)
            heading = 0
            set = false
        } catch {
            self.error = w.insides[(error as? Panorama.Problem)?.key ?? "unreadable"]
        }
        reading = false
    }

    func startHere(_ rules: InsideRules) {
        heading = looking.heading(0, rules)
        set = true
    }

    /// Sent, facing the way they chose. True once it's on the listing.
    func send(_ lot: Int64, _ api: TyrebiterAPI, _ member: MemberSession) async -> Bool {
        guard let photo, sent == nil else { return false }
        error = nil
        sent = 0
        defer { sent = nil }
        do {
            try await api.sendInside(lot, heading: heading, large: photo.large, small: photo.small) { gone in
                Task { @MainActor [weak self] in if self?.sent != nil { self?.sent = gone } }
            }
            return true
        } catch {
            self.error = member.words(error)
            return false
        }
    }
}

/// Adding a listing's inside, or another in its place. `sent`: it's on the listing, with what to say.
struct InsideMakerView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    let listing: SpinListing
    let w: SpinMakeWords
    let sent: (String) async -> Void
    let close: () -> Void
    @State private var model = InsideMakerModel()
    @State private var picked: PhotosPickerItem?

    var body: some View {
        Group {
            if model.photo == nil {
                InsideHow(title: listing.title, w: w, reading: model.reading, error: model.error, picked: $picked, close: close)
            } else {
                Beside { height in
                    PhotoBox(height: height) { InsidePane(inside: SpinInside(url: "", small: "", heading: 0), title: listing.title, looking: model.looking, bare: true) }
                        .clipShape(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
                } second: {
                    controls
                }
            }
        }
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await model.choose(item, w) }
        }
    }

    @ViewBuilder
    private var controls: some View {
        let i = w.insides, sending = model.sent != nil
        Text(i["preview"]).font(Txt.body).foregroundStyle(Palette.ink)
        PillButton(title: i["startHere"], kind: .soft, wide: true) {
            model.startHere(app.shared.words.insides)
            UIAccessibility.post(notification: .announcement, argument: i["startSet"])
        }
        .disabled(sending)
        if model.set { Text(i["startSet"]).font(Txt.muted).foregroundStyle(Palette.muted) }
        if let error = model.error { NoticeBox(text: error) }
        if let gone = model.sent {
            Text(Words.fill(i["saving"], ["pct": "\(min(99, Int(gone * 100)))"])).font(Txt.strong).foregroundStyle(Palette.ink).accessibilityAddTraits(.updatesFrequently)
            ProgressView(value: gone).tint(Palette.blueFill).accessibilityHidden(true)
        } else {
            PillButton(title: i["save"], wide: true) {
                Task {
                    guard await model.send(listing.id, app.api, member) else { return }
                    await sent(i[listing.spin == nil ? "savedNoSpin" : "saved"])
                    close()
                }
            }
            ChoosePhoto(title: i["another"], filled: false, picked: $picked)
            Button(i["cancel"], action: close).font(Txt.strong).foregroundStyle(Palette.muted)
        }
    }
}

/// How to take one, and choosing it.
struct InsideHow: View {
    let title: String
    let w: SpinMakeWords
    let reading: Bool
    let error: String?
    @Binding var picked: PhotosPickerItem?
    let close: () -> Void

    var body: some View {
        let i = w.insides
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(Words.fill(i["makerTitle"], ["title": title])).font(Txt.d3).tracking(-1).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                Text(i["lede"]).font(Txt.muted).foregroundStyle(Palette.muted)
                VStack(alignment: .leading, spacing: 12) {
                    Text(i["howTitle"]).font(Txt.title).foregroundStyle(Palette.ink).accessibilityAddTraits(.isHeader)
                    Steps(steps: i.list("how"))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(18)
                .filled(Palette.panel, radius: Metrics.soft)
                if let error { NoticeBox(text: error) }
                ChoosePhoto(title: i[reading ? "reading" : "choose"], filled: true, picked: $picked).disabled(reading)
                PillButton(title: i["cancel"], kind: .soft, wide: true, action: close)
            }
            .frame(maxWidth: Spread.form.rawValue, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
    }
}

/// The system's own photo picker behind one of our buttons: the app sees only the photo they choose.
private struct ChoosePhoto: View {
    @Environment(\.isEnabled) private var enabled
    let title: String
    /// The page's main button, or a quiet one.
    let filled: Bool
    @Binding var picked: PhotosPickerItem?

    var body: some View {
        // the label's drawn apart from this view (a Sendable closure): it gets what it needs, not the view
        let title = title, filled = filled, enabled = enabled
        PhotosPicker(selection: $picked, matching: .images, preferredItemEncoding: .current) { [title, filled, enabled] in
            Text(title).font(Txt.strong)
                .foregroundStyle(!enabled ? Palette.muted : filled ? Color.white : Palette.ink)
                .frame(maxWidth: .infinity, minHeight: 52)
                .soft(!enabled ? Palette.panel2 : filled ? Palette.blueFill : nil, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
    }
}
