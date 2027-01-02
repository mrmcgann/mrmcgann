import SwiftUI
import UIKit
import TyrebiterKit
import UserNotifications

@MainActor
@Observable
final class NoticesModel {
    var list: [Notice]?
    var failed = false

    func load(_ api: TyrebiterAPI, _ member: MemberSession) async {
        do {
            list = try await api.notifications()
            failed = false
            // seen: the count on the tab and the app's icon goes back to nothing
            if (list ?? []).contains(where: { $0.readAt == nil }) {
                try? await api.markNotificationsRead()
            }
            member.read()
        } catch {
            if list == nil { failed = true }
            _ = member.words(error)
        }
    }
}

/// Everything we've sent the member, newest first; opening it marks them read.
struct NotificationsView: View {
    @Environment(AppModel.self) private var app
    @Environment(MemberSession.self) private var member
    @Environment(Navigator.self) private var nav
    @State private var model = NoticesModel()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                ScreenHead(title: "Notifications.", sub: app.words.notifications["line"])
                NavigationLink(value: Route.alerts) { Text("Change what we send ›").font(Txt.strong).foregroundStyle(Palette.blue) }.buttonStyle(LinkStyle())
                if let list = model.list {
                    if list.isEmpty {
                        EmptyBox(title: "Nothing yet.", sub: app.words.notifications["empty"] ?? "")
                    }
                    ForEach(list) { n in row(n) }
                } else if model.failed {
                    CantReach { Task { await model.load(app.api, member) } }
                } else {
                    LoadingView()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .toolbar(.hidden, for: .navigationBar)
        .refreshing { await model.load(app.api, member) }
        .task { await model.load(app.api, member) }
    }

    private func row(_ n: Notice) -> some View {
        let unread = n.readAt == nil
        return Button {
            if let link = n.link { nav.open(link: link) }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                Ends(.firstTextBaseline, under: 2) {
                    Text(n.title).font(Txt.strong).foregroundStyle(Palette.ink).multilineTextAlignment(.leading)
                } second: {
                    TimelineView(.periodic(from: .now, by: 60)) { _ in
                        Text(Words.ago(n.createdAt, now: app.now())).font(Txt.small).foregroundStyle(Palette.muted)
                    }
                }
                if let body = n.body, !body.isEmpty { Text(body).font(Txt.muted).foregroundStyle(Palette.muted).multilineTextAlignment(.leading) }
                if n.link != nil { Text("Open ›").font(Txt.label).foregroundStyle(Palette.blue) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .soft(unread ? Palette.bg : nil, in: RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Metrics.soft, style: .continuous).stroke(unread ? Palette.line : Color.clear, lineWidth: 1))
        }
        .buttonStyle(PressStyle())
        .disabled(n.link == nil)
        .accessibilityElement(children: .combine)
    }
}

@MainActor
@Observable
final class AlertsModel {
    /// Each kind's push and email, as the member gets them now.
    var on: [String: [String: Bool]] = [:]
    var remindDefault: Int?
    var loaded = false
    var failed = false
    var saved: String?
    var push: UNAuthorizationStatus = .notDetermined

    func load(_ api: TyrebiterAPI, kinds: [String]) async {
        do {
            let s = try await api.notifySettings()
            var map: [String: [String: Bool]] = [:]
            for k in kinds {
                map[k] = ["push": Words.alertOn(s.notify, kind: k, channel: "push", marketplace: true),
                          "email": Words.alertOn(s.notify, kind: k, channel: "email", marketplace: true)]
            }
            on = map
            remindDefault = s.remindDefault
            loaded = true
            failed = false
        } catch {
            if !loaded { failed = true }
        }
        push = await Push.status()
    }

    func save(_ api: TyrebiterAPI) async -> String? {
        do {
            try await api.saveNotifySettings(on, remindDefault: remindDefault)
            saved = "Saved."
            return nil
        } catch {
            saved = nil
            return (error as? APIFailure)?.message ?? APIFailure.offline.message
        }
    }
}

/// The alerts a member chooses, by kind: push on this phone and email (the marketplace never texts), the reminder a new
/// watch takes, and this phone's own permission for alerts.
struct AlertsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.bigWords) private var big
    @Environment(MemberSession.self) private var member
    @Environment(\.openURL) private var openURL
    @State private var model = AlertsModel()
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                ScreenHead(title: "Alerts.", sub: "Choose what we send, and how.")
                phone
                if model.loaded {
                    kinds
                    reminder
                    Text(app.words.alerts?.note ?? "").font(Txt.small).foregroundStyle(Palette.muted)
                } else if model.failed {
                    CantReach { Task { await load() } }
                } else {
                    LoadingView()
                }
                if let error { NoticeBox(text: error) } else if let saved = model.saved { NoticeBox(text: saved, ok: true) }
                SiriPart()
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, 20)
        }
        .background(Palette.bg)
        .navigationTitle("Alerts")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async { await model.load(app.api, kinds: app.words.alerts?.kinds ?? []) }

    /// This phone's or iPad's permission: ask (once), or how to turn it back on in Settings.
    @ViewBuilder
    private var phone: some View {
        switch model.push {
        case .notDetermined:
            Panel(fill: Palette.skySoft) {
                Text("Get alerts on this device").font(Txt.title).foregroundStyle(Palette.ink)
                Text("Outbid, closing soon, answers to your questions and new matches for your searches, the moment they happen.").font(Txt.small).foregroundStyle(Palette.ink2)
                PillButton(title: "Turn on notifications") {
                    Task {
                        if await Push.ask() { await member.registerPush() }
                        model.push = await Push.status()
                    }
                }
            }
        case .denied:
            Panel(fill: Palette.panel) {
                Text("Notifications are off for Tyrebiter").font(Txt.title).foregroundStyle(Palette.ink)
                Text("Turn them on in Settings to get push alerts here. Email alerts still come.").font(Txt.small).foregroundStyle(Palette.ink2)
                PillButton(title: "Open Settings", kind: .soft) {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
            }
        default:
            EmptyView()
        }
    }

    private var kinds: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !big {
                HStack {
                    Spacer()
                    Text("Push").font(Txt.label).fixedSize().frame(width: 60)
                    Text("Email").font(Txt.label).fixedSize().frame(width: 60)
                }
                .foregroundStyle(Palette.muted)
                .padding(.bottom, 4)
            }
            ForEach(app.words.alerts?.rows ?? [], id: \.value) { row in
                // a business's automatic reply only ever comes by email (migration 79): no push switch for it
                let pushed = app.words.alerts?.emailOnly.contains(row.value) != true
                VStack(alignment: .leading, spacing: 6) {
                    if big {
                        // for somebody whose words are big, each switch on a line under it with its name
                        Text(row.label).font(Txt.body).foregroundStyle(Palette.ink)
                        if pushed { named("Push", toggle(row.value, "push", row.label)) }
                        named("Email", toggle(row.value, "email", row.label))
                    } else {
                        HStack(spacing: 8) {
                            Text(row.label).font(Txt.body).foregroundStyle(Palette.ink).frame(maxWidth: .infinity, alignment: .leading)
                            if pushed {
                                toggle(row.value, "push", row.label).frame(width: 60)
                            } else {
                                Color.clear.frame(width: 60, height: 1).accessibilityHidden(true)
                            }
                            toggle(row.value, "email", row.label).frame(width: 60)
                        }
                    }
                }
                .padding(.vertical, 10)
                .overlay(alignment: .bottom) { Divider() }
            }
        }
    }

    private func named(_ name: String, _ one: some View) -> some View {
        HStack {
            Text(name).font(Txt.label).foregroundStyle(Palette.muted).accessibilityHidden(true)
            Spacer(minLength: 8)
            one
        }
    }

    private func toggle(_ kind: String, _ channel: String, _ label: String) -> some View {
        Toggle(isOn: Binding(
            get: { model.on[kind]?[channel] ?? false },
            set: { value in
                model.on[kind, default: [:]][channel] = value
                Task { error = await model.save(app.api) }
            })) { EmptyView() }
            .labelsHidden()
            .tint(Palette.blueFill)
            .accessibilityLabel("\(label): \(channel == "push" ? "push" : "email")")
    }

    /// The reminder choices as chips: no reminder is 0.
    private var reminderChoices: [(value: Int, label: String)] {
        let short: [RemindChoice] = app.words.remind?.short ?? []
        return short.map { c in (value: c.hours ?? 0, label: c.label) }
    }

    private var reminder: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Watchlist reminders").font(Txt.title).foregroundStyle(Palette.ink)
            Text(app.words.remind?.hint ?? "").font(Txt.small).foregroundStyle(Palette.muted)
            ChipRow(choices: reminderChoices, selected: model.remindDefault ?? 0) { h in
                model.remindDefault = h == 0 ? nil : h
                Task { error = await model.save(app.api) }
            }
        }
    }
}
