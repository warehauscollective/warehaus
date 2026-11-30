import AppKit
import RunnerSupervisor
import SwiftUI

/// The menu bar dropdown (Figma: Projects / P07 · Runner app, Menu 1166:18029
/// Dark, 1166:18030 Light). A window-style MenuBarExtra, 300 wide: a header
/// with the status, then menu rows. Always Dark (Peter, 2026-11-29), so it
/// reads `PortalToken.dark` only.
public struct RunnerMenuView: View {
    @ObservedObject var model: RunnerAppModel
    @Environment(\.openWindow) private var openWindow

    public init(model: RunnerAppModel) {
        self.model = model
    }

    public var body: some View {
        let menu = model.menu
        VStack(alignment: .leading, spacing: PortalSize.menuRowGap) {
            MenuHeader(menu: menu)
            MenuDivider()
            ForEach(Array(menu.primary.enumerated()), id: \.offset) { _, item in
                MenuRow(item.title) { model.perform(item.action) }
            }
            MenuDivider()
            if let pause = menu.secondaryPause {
                MenuRow(pause.title) { model.perform(pause.action) }
            }
            if menu.showsUpdateLine {
                updateRows(waitsForRun: menu.updateWaitsForRun)
            }
            MenuRow("Start at login", trailing: model.loginItemOn ? "On" : "Off") { model.toggleLoginItem() }
            MenuDivider()
            MenuRow("Remove this runner…", role: .destructive) {
                model.clearRemoveMessage()
                openWindow(id: RunnerScenes.removeWindowID)
                NSApp.activate(ignoringOtherApps: true)
            }
            MenuRow("Quit", trailing: "⌘Q") { model.quit() }
                .keyboardShortcut("q")
        }
        .padding(7)
        .frame(width: 300)
        .background(
            RoundedRectangle(cornerRadius: PortalSize.menuRadius)
                .fill(PortalToken.surface.dark)
                .overlay(RoundedRectangle(cornerRadius: PortalSize.menuRadius).strokeBorder(PortalToken.border2.dark))
        )
        .environment(\.colorScheme, .dark)
    }

    /// The update line, then Check for update (design iteration 2, AppUpdate.swift).
    @ViewBuilder
    private func updateRows(waitsForRun: Bool) -> some View {
        let line = model.updateLine
        MenuRow(line.title, trailing: line.trailing, enabled: false) {}
        if line.offersCheck { MenuRow("Check for update") { model.checkForUpdate() } }
    }
}

struct MenuHeader: View {
    let menu: MenuState

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Warehaus runner")
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(PortalToken.faint.dark)
            HStack(spacing: 8) {
                Circle().fill(dotColor).frame(width: PortalSize.dot, height: PortalSize.dot)
                Text(menu.status.rawValue)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(PortalToken.fg.dark)
            }
            ForEach(Array(menu.lines.enumerated()), id: \.offset) { _, line in
                Text(line)
                    .font(.system(size: 12))
                    .foregroundStyle(PortalToken.muted.dark)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 10)
        .padding(.top, 8)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var dotColor: Color {
        switch menu.status {
        case .ready, .working: return PortalToken.success.dark
        case .paused, .waiting: return PortalToken.warning.dark
        case .needsAttention: return PortalToken.danger.dark
        }
    }
}

struct MenuDivider: View {
    var body: some View {
        Rectangle()
            .fill(PortalToken.border.dark)
            .frame(height: 1)
            .padding(.vertical, 1)
    }
}

/// One row, 27 high, highlighted on hover with surface-2.
struct MenuRow: View {
    enum Role { case normal, destructive }

    let title: String
    var trailing: String?
    var role: Role
    var enabled: Bool
    let action: () -> Void
    @State private var hovering = false

    init(_ title: String, trailing: String? = nil, role: Role = .normal, enabled: Bool = true, action: @escaping () -> Void) {
        self.title = title
        self.trailing = trailing
        self.role = role
        self.enabled = enabled
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            HStack {
                Text(title).foregroundStyle(titleColor)
                Spacer(minLength: 8)
                if let trailing {
                    Text(trailing).font(.system(size: 12)).foregroundStyle(PortalToken.faint.dark)
                }
            }
            .font(.system(size: 13))
            .padding(.horizontal, 10)
            .frame(height: PortalSize.menuRowHeight)
            .contentShape(Rectangle())
            .background(
                RoundedRectangle(cornerRadius: PortalSize.menuRowRadius)
                    .fill(hovering && enabled ? PortalToken.surface2.dark : .clear)
            )
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .onHover { hovering = $0 }
    }

    private var titleColor: Color {
        if !enabled { return PortalToken.muted.dark }
        return role == .destructive ? PortalToken.danger.dark : PortalToken.fg.dark
    }
}
