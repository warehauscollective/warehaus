import AppKit
import NotificationRouting
import PortalWindow
import UserNotifications

/// The app delegate, through `@NSApplicationDelegateAdaptor`. It wires the
/// pieces that must not know each other:
/// - warehaus:// links (Info.plist CFBundleURLTypes), including one that
///   launched the app, go to the Portal window raw. The window passes them to
///   the page with `navigate`; nothing here reads the route.
/// - One notification router is the UNUserNotificationCenter delegate. A
///   Portal alert click opens its link in the window; a runner notification
///   click opens the window too, where the runner chip says what is wrong.
/// - The Dock and the window (brief, Dock and window): every launch opens the
///   Portal window, a Dock click always brings it to the front, and closing
///   the last window leaves the app, the runner and the Dock icon running.
@MainActor
public final class RunnerAppDelegate: NSObject, NSApplicationDelegate {
    public let notifications = NotificationRouter()

    override public init() {}

    public func applicationWillFinishLaunching(_ notification: Notification) {
        notifications.register(source: AlertNotificationContent.source) { userInfo in
            PortalWindowController.shared.openNotification(userInfo: userInfo)
        }
        notifications.register(source: SystemNotifier.source) { _ in
            PortalWindowController.shared.show()
        }
        // A bare binary has no bundle id, and UNUserNotificationCenter traps without one.
        if Bundle.main.bundleIdentifier != nil {
            UNUserNotificationCenter.current().delegate = notifications
        }
    }

    public func applicationDidFinishLaunching(_ notification: Notification) {
        DispatchQueue.main.async {
            // With a Dock icon the app is a regular app, and SwiftUI opens its
            // first scene window at launch. The Remove dialog opens only when asked.
            for window in NSApp.windows where window.identifier?.rawValue.hasPrefix(RunnerScenes.removeWindowID) == true {
                window.close()
            }
            // An update relaunch puts the window back where it was instead.
            if PortalWindowController.shared.restoreAfterUpdate() { return }
            guard RunnerAppModel.opensPortalAtLaunch() else { return }
            PortalWindowController.shared.show()
        }
    }

    /// A Dock click, with or without a visible window, shows the Portal window
    /// and brings it to the front. Returns false so AppKit and SwiftUI do not
    /// also open a scene window (the Remove dialog) on their own.
    public func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        PortalWindowController.shared.show()
        return false
    }

    /// Only Quit in the menu stops the app.
    public func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    public func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            PortalWindowController.shared.open(portalLink: url.absoluteString)
        }
    }
}
