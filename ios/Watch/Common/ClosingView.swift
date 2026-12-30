import SwiftUI
import TyrebiterKit
import WidgetKit

/// What it shows from a moment on.
struct ClosingEntry: TimelineEntry {
    let date: Date
    /// The next to close; nil when there's nothing, or nobody's logged in.
    var item: WristFace.Item?
    var loggedIn = true
}

/// The face's drawing, in each shape a watch face has room for. Its colours are the face's own, but for a listing they've been
/// outbid on.
struct ClosingView: View {
    let entry: ClosingEntry
    let words: WordSet
    let family: WidgetFamily

    var body: some View {
        switch family {
        case .accessoryCircular: circle
        case .accessoryCorner: corner
        case .accessoryInline: inline
        default: rectangle
        }
    }

    private var face: [String: String] { words.map("face") }
    /// Nothing to show, and why: nothing's closing, or nobody's logged in.
    private var nothing: String { face[entry.loggedIn ? "none" : "open"] ?? "" }
    private func state(_ item: WristFace.Item) -> String { words[item.state == "outbid" ? "outbid" : item.state == "winning" ? "winning" : "watching"] }
    private func symbol(_ item: WristFace.Item?) -> String { item?.state == "outbid" ? "exclamationmark.circle.fill" : "clock" }

    @ViewBuilder
    private var rectangle: some View {
        if let item = entry.item {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Image(systemName: symbol(item)).imageScale(.small)
                    Text(state(item))
                    Spacer(minLength: 2)
                    Text(item.price)
                }
                .font(.system(.footnote, design: .rounded, weight: .semibold))
                .foregroundStyle(item.state == "outbid" ? Color.orange : Color.primary)
                .privacySensitive()
                .widgetAccentable()
                Text(item.title).font(.system(.body, design: .rounded, weight: .semibold)).lineLimit(1)
                Text(item.ends, style: .relative).font(.system(.footnote, design: .rounded)).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        } else {
            VStack(alignment: .leading, spacing: 1) {
                Text("Tyrebiter").font(.system(.footnote, design: .rounded, weight: .semibold)).widgetAccentable()
                Text(nothing).font(.system(.body, design: .rounded))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var circle: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Image(systemName: symbol(entry.item)).font(.system(size: 13, weight: .semibold)).widgetAccentable()
                if let item = entry.item {
                    Text(item.ends, style: .relative).font(.system(size: 11, weight: .semibold, design: .rounded))
                        .multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.6)
                }
            }
            .padding(4)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(entry.item.map { "\(state($0)): \($0.title)" } ?? nothing)
    }

    private var corner: some View {
        Image(systemName: symbol(entry.item)).font(.system(size: 20, weight: .semibold)).widgetAccentable()
            .widgetLabel {
                if let item = entry.item { Text(item.ends, style: .relative) } else { Text(nothing) }
            }
    }

    @ViewBuilder
    private var inline: some View {
        if let item = entry.item {
            // the time first: it's cut short at the end
            Label { Text(item.ends, style: .relative) + Text(" · \(item.title)") } icon: { Image(systemName: symbol(item)) }
        } else {
            Label(nothing, systemImage: symbol(nil))
        }
    }
}
