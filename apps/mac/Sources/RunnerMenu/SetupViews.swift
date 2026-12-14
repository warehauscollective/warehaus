import AppKit
import RunnerSupervisor
import SwiftUI

/// The first-launch checklist (Figma: Projects / P07 · Runner app, First launch
/// checklist 1166:17944, Dark and Light).
public struct SetupChecklistView: View {
    @ObservedObject var model: SetupModel

    public init(model: SetupModel) {
        self.model = model
    }

    public var body: some View {
        let state = model.checklist
        VStack(alignment: .leading, spacing: 0) {
            Text(ChecklistState.heading)
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(PortalToken.fg.color)
                .padding(.bottom, 14)
            Text(ChecklistState.subtitle)
                .font(.system(size: 13))
                .foregroundStyle(PortalToken.muted.color)
                .padding(.bottom, 16)
            VStack(spacing: 8) {
                ForEach(state.rows, id: \.step) { row in
                    ChecklistRowView(row: row) { model.perform($0) }
                }
                CursorKeyRowView(row: state.cursorKey, perform: { model.perform($0) }) { key in
                    Task { await model.submitCursorKey(key) }
                }
            }
            if let notice = state.notice {
                NoticeView(notice: notice) { model.perform($0) }
                    .padding(.top, 8)
            }
            Text(state.footer)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(PortalToken.faint.color)
                .padding(.top, 16)
        }
        .padding(.horizontal, 24)
        .padding(.top, 16)
        .padding(.bottom, 20)
        .frame(width: 520, alignment: .leading)
        .background(PortalToken.surface.color)
    }
}

struct ChecklistRowView: View {
    let row: ChecklistRow
    let perform: (ChecklistAction) -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            indicator
                .frame(width: PortalSize.mark, height: PortalSize.mark)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.step.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(locked ? PortalToken.muted.color : PortalToken.fg.color)
                Text(row.detail)
                    .font(.system(size: 12))
                    .foregroundStyle(PortalToken.muted.color)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 270, alignment: .leading)
            }
            Spacer(minLength: 12)
            trailing
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        .portalCard()
    }

    private var locked: Bool {
        if case .button(_, _, enabled: false) = row.status { return true }
        return false
    }

    @ViewBuilder private var indicator: some View {
        switch row.status {
        case .done:
            ZStack {
                Circle().fill(PortalToken.success.color)
                Image(systemName: "checkmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(PortalToken.onSuccess.color)
            }
        case .working:
            ProgressView().controlSize(.small)
        case .problem:
            Image(systemName: "exclamationmark.circle.fill")
                .resizable()
                .foregroundStyle(PortalToken.warning.color)
        case .button:
            Circle()
                .strokeBorder(locked ? PortalToken.border2.color : PortalToken.fg.color, lineWidth: PortalSize.markRing)
        }
    }

    @ViewBuilder private var trailing: some View {
        switch row.status {
        case let .button(title, action, enabled):
            if enabled {
                Button(title) { perform(action) }.buttonStyle(PrimaryButtonStyle())
            } else {
                Button(title) {}.buttonStyle(SecondaryButtonStyle()).disabled(true)
            }
        case let .problem(title, action):
            Button(title) { perform(action) }.buttonStyle(SecondaryButtonStyle())
        case .done, .working:
            EmptyView()
        }
    }
}

/// The optional Cursor key row: Not set, Set with Replace and Remove, the
/// entry field and its error. The key is typed into a SecureField, handed to
/// the model once, and cleared. Nothing here ever shows it.
struct CursorKeyRowView: View {
    let row: CursorKeyRow
    let perform: (ChecklistAction) -> Void
    let submit: (String) -> Void
    @State private var typed = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 12) {
                indicator
                    .frame(width: PortalSize.mark, height: PortalSize.mark)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(CursorKeyRow.title)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(PortalToken.fg.color)
                        Text(CursorKeyRow.optional)
                            .font(.system(size: 11))
                            .foregroundStyle(PortalToken.faint.color)
                    }
                    Text(row.detail)
                        .font(.system(size: 12))
                        .foregroundStyle(PortalToken.muted.color)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 270, alignment: .leading)
                }
                Spacer(minLength: 12)
                trailing
            }
            if case let .entry(error) = row.status {
                HStack(spacing: 8) {
                    SecureField("Cursor API key", text: $typed)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13, design: .monospaced))
                        .foregroundStyle(PortalToken.fg.color)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(RoundedRectangle(cornerRadius: PortalSize.buttonRadius).fill(PortalToken.surface.color))
                        .overlay(
                            RoundedRectangle(cornerRadius: PortalSize.buttonRadius)
                                .strokeBorder(error == nil ? PortalToken.border2.color : PortalToken.danger.color)
                        )
                        .onSubmit(send)
                    Button("Cancel") {
                        typed = ""
                        perform(.cancelCursorKey)
                    }
                    .buttonStyle(SecondaryButtonStyle())
                    Button("Check and save", action: send)
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(typed.isEmpty)
                }
                .padding(.leading, PortalSize.mark + 12)
                if let error {
                    Text(error)
                        .font(.system(size: 12))
                        .foregroundStyle(PortalToken.danger.color)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.leading, PortalSize.mark + 12)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        .portalCard()
    }

    private func send() {
        let key = typed
        typed = ""
        guard !key.isEmpty else { return }
        submit(key)
    }

    @ViewBuilder private var indicator: some View {
        switch row.status {
        case .set:
            ZStack {
                Circle().fill(PortalToken.success.color)
                Image(systemName: "checkmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(PortalToken.onSuccess.color)
            }
        case .working:
            ProgressView().controlSize(.small)
        case .entry(error: .some):
            Image(systemName: "exclamationmark.circle.fill")
                .resizable()
                .foregroundStyle(PortalToken.warning.color)
        case .notSet, .entry:
            Circle().strokeBorder(PortalToken.border2.color, style: StrokeStyle(lineWidth: PortalSize.markRing, dash: [2, 2]))
        }
    }

    @ViewBuilder private var trailing: some View {
        switch row.status {
        case .notSet:
            Button("Add key") { perform(.enterCursorKey) }.buttonStyle(SecondaryButtonStyle())
        case .set:
            HStack(spacing: 8) {
                Button("Replace") { perform(.enterCursorKey) }.buttonStyle(SecondaryButtonStyle())
                Button("Remove") { perform(.removeCursorKey) }.buttonStyle(SecondaryButtonStyle())
            }
        case .working, .entry:
            EmptyView()
        }
    }
}

struct NoticeView: View {
    let notice: OldAgentNotice
    let perform: (ChecklistAction) -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            if notice.working {
                ProgressView().controlSize(.small)
            } else {
                Image(systemName: "info.circle").foregroundStyle(PortalToken.muted.color)
            }
            Text(notice.text)
                .font(.system(size: 12))
                .foregroundStyle(PortalToken.muted.color)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if let action = notice.action {
                Button("Replace it") { perform(action) }.buttonStyle(SecondaryButtonStyle())
            }
        }
        .padding(12)
        .background(
            RoundedRectangle(cornerRadius: PortalSize.cardRadius)
                .strokeBorder(PortalToken.border.color, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
        )
    }
}

/// The pairing window (Figma: Projects / P07 · Runner app, Pairing 1166:17982,
/// Dark and Light).
public struct PairingView: View {
    @ObservedObject var model: SetupModel
    let close: () -> Void

    public init(model: SetupModel, close: @escaping () -> Void) {
        self.model = model
        self.close = close
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Confirm this Mac in the Portal")
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(PortalToken.fg.color)
                .padding(.bottom, 14)
            Text("We opened the Portal in your browser with this code filled in. Check it matches, then click Confirm and pair.")
                .font(.system(size: 13))
                .foregroundStyle(PortalToken.muted.color)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 16)
            VStack(spacing: 8) {
                Text("PAIRING CODE")
                    .font(.system(size: 11, design: .monospaced))
                    .tracking(0.5)
                    .foregroundStyle(PortalToken.faint.color)
                Text(model.pairingCode?.code ?? "")
                    .font(.system(size: 34, weight: .regular, design: .monospaced))
                    .foregroundStyle(PortalToken.fg.color)
                    .textSelection(.enabled)
                if let code = model.pairingCode {
                    Text("Runner id: \(code.runnerId) · expires in \(code.remaining(now: model.now))")
                        .font(.system(size: 12))
                        .foregroundStyle(PortalToken.muted.color)
                }
            }
            .padding(.vertical, 20)
            .frame(maxWidth: .infinity)
            .portalCard()
            HStack(spacing: 8) {
                Circle().fill(PortalToken.warning.color).frame(width: PortalSize.dot, height: PortalSize.dot)
                Text("Waiting for confirmation…")
                    .font(.system(size: 13))
                    .foregroundStyle(PortalToken.muted.color)
            }
            .padding(.top, 18)
            HStack(spacing: 8) {
                Button("Cancel") {
                    model.cancelPairing()
                    close()
                }
                .buttonStyle(SecondaryButtonStyle())
                .keyboardShortcut(.cancelAction)
                Button("Open Portal again") { model.openPortalForPairing() }
                    .buttonStyle(PrimaryButtonStyle())
            }
            .padding(.top, 18)
        }
        .padding(.horizontal, 24)
        .padding(.top, 16)
        .padding(.bottom, 24)
        .frame(width: 520, alignment: .leading)
        .background(PortalToken.surface.color)
    }
}

// MARK: - Styles from the design (PortalTokens.swift)

extension View {
    /// A checklist or code card: surface-2 fill, border stroke, radius 10.
    func portalCard() -> some View {
        background(RoundedRectangle(cornerRadius: PortalSize.cardRadius).fill(PortalToken.surface2.color))
            .overlay(RoundedRectangle(cornerRadius: PortalSize.cardRadius).strokeBorder(PortalToken.border.color))
    }
}

/// Accent fill, bg text: Install, Open Portal again.
struct PrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(PortalToken.bg.color)
            .padding(.horizontal, PortalSize.buttonPaddingH)
            .padding(.vertical, PortalSize.buttonPaddingV)
            .background(
                RoundedRectangle(cornerRadius: PortalSize.buttonRadius)
                    .fill(PortalToken.accent.color.opacity(configuration.isPressed ? 0.8 : 1))
            )
    }
}

/// Surface-2 fill, border-2 stroke: Cancel, a locked Pair.
struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(enabled ? PortalToken.fg.color : PortalToken.muted.color)
            .padding(.horizontal, PortalSize.buttonPaddingH)
            .padding(.vertical, PortalSize.buttonPaddingV)
            .background(
                RoundedRectangle(cornerRadius: PortalSize.buttonRadius)
                    .fill(PortalToken.surface2.color.opacity(configuration.isPressed ? 0.8 : 1))
            )
            .overlay(RoundedRectangle(cornerRadius: PortalSize.buttonRadius).strokeBorder(PortalToken.border2.color))
    }
}

/// Danger fill: Remove runner. Its text is the onDanger exception.
struct DangerButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(PortalToken.onDanger.color)
            .padding(.horizontal, PortalSize.buttonPaddingH)
            .padding(.vertical, PortalSize.buttonPaddingV)
            .background(
                RoundedRectangle(cornerRadius: PortalSize.buttonRadius)
                    .fill(PortalToken.danger.color.opacity(configuration.isPressed ? 0.8 : 1))
            )
    }
}
