import ImageIO
import SwiftUI
import TyrebiterKit
import UIKit

/// A listing's 360° spin in its photos (migration 88): the second page, its first picture with the 360° tag. A tap opens
/// it over everything to turn (a sideways drag there turns it, rather than moving to another photo).
struct SpinPage: View {
    @Environment(AppModel.self) private var app
    let spin: ListingSpin
    let title: String
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            AsyncImage(url: spin.urls.first.flatMap(URL.init(string:))) { phase in
                if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
            }
            .overlay(alignment: .topLeading) { TagView(label: app.shared.words.spin("tag"), colour: Palette.ink, ink: Palette.onInk).padding(12) }
            .overlay(alignment: .bottom) {
                Text(app.shared.words.spin("open")).font(Txt.jakarta("Bold", 14, .subheadline)).foregroundStyle(Palette.ink)
                    .padding(.horizontal, 14).padding(.vertical, 8).background(Palette.card.opacity(0.92), in: Capsule()).padding(.bottom, 34)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(app.shared.words.spin("label", ["title": title]))
        .fullScreenCover(isPresented: $open) { SpinViewer(spin: spin, title: title) }
    }
}

/// The spin over everything: turned by dragging, by VoiceOver (it's adjustable, saying how far round), or "Spin it"
/// (never on its own). The first picture shows straight away; the rest load once it's open, with how far along. Each is
/// drawn no bigger than the screen needs, so a spin of 72 pictures fits in memory. A spin with a 360° photo of the inside
/// (migration 136) has Outside and Inside under its bar, as the reference site's 360° spins puts its interior spin with its
/// exterior one: the inside is looked round there (InsidePane). Its hotspots (migration 144) are dots on the pictures
/// they're on and a list under it (the list turns it to one and opens its card); Hide hotspots takes the dots away.
struct SpinViewer: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let spin: ListingSpin
    let title: String
    @State private var images: [UIImage?] = []
    @State private var loaded = 0
    @State private var failed = false
    @State private var frame = 0
    @State private var dragFrom: Int?
    @State private var playing = false
    @State private var moved = false
    @State private var insideOn = false
    @State private var openSpot: Int?
    @State private var dotsShown = true

    private var count: Int { spin.urls.count }
    private var ready: Bool { count > 0 && loaded >= count }
    private var words: SharedWords { app.shared.words }
    /// The picture it's turned to, else the first while the rest load.
    private var shown: UIImage? {
        if images.indices.contains(frame), let image = images[frame] { return image }
        return images.first ?? nil
    }
    /// The hotspot whose card is open.
    private var card: ListingSpot? { spin.spots.first { $0.id == openSpot } }

    /// How far along the loading is, then "Drag to spin" until it's been turned.
    private var note: String? {
        if !ready { return words.spin("loading", ["pct": String(count > 0 ? min(100, loaded * 100 / count) : 0)]) }
        return moved ? nil : words.spin("hint")
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if insideOn, let inside = spin.inside {
                InsidePane(inside: inside, title: title).padding(.top, 120)
            } else {
                GeometryReader { geo in
                    let width = geo.size.width
                    ZStack {
                        if let image = shown {
                            Image(uiImage: image).resizable().scaledToFit()
                        } else {
                            Color(white: 0.12)
                        }
                    }
                    .aspectRatio(CGFloat(spin.width) / CGFloat(max(spin.height, 1)), contentMode: .fit)
                    .overlay {
                        if ready && dotsShown {
                            GeometryReader { box in
                                ForEach(Array(spin.spots.enumerated()), id: \.element.id) { n, s in
                                    if let at = Spots.at(s, at: frame, frames: count) {
                                        SpotDot(spot: s, number: n + 1, on: s.id == openSpot) { playing = false; openSpot = s.id }
                                            .position(x: at.x * box.size.width, y: at.y * box.size.height)
                                    }
                                }
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 2).onChanged { v in
                        guard ready else { return }
                        playing = false
                        let from = dragFrom ?? frame
                        dragFrom = from
                        if abs(v.translation.width) > 3 { moved = true }
                        frame = Spin.frame(start: from, dx: v.translation.width, step: Spin.step(width: width, count: count), count: count, reverse: spin.reverse)
                    }.onEnded { _ in dragFrom = nil })
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(words.spin("label", ["title": title]))
                    .accessibilityValue(words.spin("angle", ["deg": String(Spin.angle(frame: frame, count: count))]))
                    .accessibilityHint(words.spin("keys"))
                    .accessibilityAdjustableAction { direction in
                        guard ready else { return }
                        let step = Spin.step(width: 100, count: count)
                        frame = Spin.frame(start: frame, dx: direction == .increment ? step : -step, step: step, count: count, reverse: spin.reverse)
                    }
                }
            }
            VStack {
                HStack(spacing: 10) {
                    TagView(label: insideOn ? words.spin("insideTag") : words.spin("tag"), colour: .white)
                    Spacer()
                    if ready && !insideOn {
                        Button(playing ? words.spin("stop") : words.spin("play")) { moved = true; playing.toggle() }
                            .font(Txt.jakarta("Bold", 14, .subheadline)).foregroundStyle(Palette.ink)
                            .padding(.horizontal, 14).padding(.vertical, 8).background(.white, in: Capsule())
                    }
                    Button("Close") { dismiss() }
                        .font(Txt.strong).foregroundStyle(.white)
                        .padding(.horizontal, 14).frame(minHeight: 44).background(.white.opacity(0.14), in: Capsule())
                }
                .padding(16)
                if spin.inside != nil {
                    HStack(spacing: 4) {
                        switchButton(words.spin("outside"), on: !insideOn) { insideOn = false }
                        switchButton(words.spin("inside"), on: insideOn) { playing = false; insideOn = true }
                    }
                    .padding(4)
                    .background(.white.opacity(0.14), in: Capsule())
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel(words.spin("views"))
                }
                Spacer()
                if !insideOn && ready && !spin.spots.isEmpty {
                    if let s = card {
                        SpotCard(spot: s) { openSpot = nil }.padding(.horizontal, 16)
                    }
                    SpotBar(spots: spin.spots, label: words.spots?.word("outside") ?? "", open: openSpot, shown: $dotsShown) { pick($0) }
                        .padding(.bottom, note == nil ? 24 : 6)
                }
                if insideOn {
                    EmptyView()
                } else if failed {
                    VStack(spacing: 10) {
                        Text(words.spin("failed"))
                        Button(words.spin("again")) { Task { await load() } }.font(Txt.strong)
                    }
                    .foregroundStyle(.white)
                    .padding(.bottom, 32)
                } else if let note {
                    Text(note)
                        .font(Txt.jakarta("Bold", 14, .subheadline)).foregroundStyle(Palette.ink)
                        .padding(.horizontal, 14).padding(.vertical, 8).background(.white.opacity(0.92), in: Capsule())
                        .padding(.bottom, 32)
                }
            }
        }
        // a viewer's black, with its buttons, cards and notes white on it: the same day and night
        .onBright()
        .statusBarHidden()
        .task { await load() }
        .task(id: playing) {
            // round and round, as if dragged slowly to the right, until stopped
            while playing && !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 90_000_000)
                let step = Spin.step(width: 100, count: count)
                frame = Spin.frame(start: frame, dx: step, step: step, count: count, reverse: spin.reverse)
            }
        }
    }

    /// A hotspot from the list: the spin turned to where it is, and its card opened (again, closed).
    private func pick(_ s: ListingSpot) {
        playing = false
        if openSpot == s.id { openSpot = nil; return }
        if Spots.at(s, at: frame, frames: count) == nil, let f = s.frame { frame = ((f % max(count, 1)) + max(count, 1)) % max(count, 1); moved = true }
        openSpot = s.id
    }

    /// Outside or Inside: the one showing filled in white.
    private func switchButton(_ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label).font(Txt.jakarta("Bold", 15, .subheadline)).foregroundStyle(on ? Palette.ink : .white)
                .padding(.horizontal, 18).frame(minHeight: 36).background(on ? Color.white : Color.clear, in: Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// Every picture, six at a time, each drawn at most 960 pixels on its longer side (720 for a spin of more than 40),
    /// so even 72 of them fit in memory.
    private func load() async {
        failed = false
        loaded = 0
        images = Array(repeating: nil, count: count)
        let urls = spin.urls.compactMap(URL.init(string:))
        guard urls.count == count else { failed = true; return }
        let side: CGFloat = count > 40 ? 720 : 960
        await withTaskGroup(of: (Int, Picture).self) { group in
            var next = 0
            while next < min(6, urls.count) {
                let i = next, url = urls[i]
                group.addTask { (i, await Self.picture(url, maxSide: side)) }
                next += 1
            }
            for await (i, picture) in group {
                if let image = picture.image { images[i] = image; loaded += 1 } else { failed = true }
                if next < urls.count {
                    let j = next, url = urls[j]
                    group.addTask { (j, await Self.picture(url, maxSide: side)) }
                    next += 1
                }
            }
        }
    }

    /// A picture drawn off the main thread, handed back to it (a UIImage never changes once made).
    private struct Picture: @unchecked Sendable { let image: UIImage? }

    /// A picture, fetched and drawn smaller off the main thread.
    private nonisolated static func picture(_ url: URL, maxSide: CGFloat) async -> Picture {
        guard let answer = try? await URLSession.shared.data(from: url) else { return Picture(image: nil) }
        let (data, response) = answer
        guard (response as? HTTPURLResponse)?.statusCode ?? 200 < 400, let source = CGImageSourceCreateWithData(data as CFData, nil) else { return Picture(image: nil) }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                                        kCGImageSourceThumbnailMaxPixelSize: maxSide]
        return Picture(image: CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map { UIImage(cgImage: $0) })
    }
}
