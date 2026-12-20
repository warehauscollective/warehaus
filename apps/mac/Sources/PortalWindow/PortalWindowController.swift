import AppKit
import NativeBridge
import OSLog
import WebKit

/// The Portal in one window: a WKWebView under a transparent 40px title bar
/// strip (Figma, Projects / Mac app, 1440 and 1024 frames). It is the Mac
/// adapter of the native bridge. It knows nothing about the runner.
@MainActor
public final class PortalWindowController: NSObject {
    public static let titleBarHeight: CGFloat = 40
    public static let minimumSize = NSSize(width: 1024, height: 768)
    public static let defaultSize = NSSize(width: 1440, height: 900)

    /// The app's one Portal window.
    public static let shared = PortalWindowController(
        origins: PortalOrigins.current(),
        appVersion: ShellScript.appVersion(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String)
    )

    let origins: PortalOrigins?
    let appVersion: String
    private let openInBrowser: (URL) -> Void
    private let notifier: AlertNotifying
    private var tracker: AlertTracker
    /// What the Mac lets the app do; the hello claims `notify` only when authorized.
    private(set) var permission: NotificationPermission = .notDetermined
    let log = Logger(subsystem: "co.warehaus.runner.app", category: "PortalWindow")

    private(set) var window: NSWindow?
    private(set) var webView: WKWebView?
    private var bridge: BridgeProxy?
    /// True once the current page finished loading and got its hello.
    private(set) var pageReady = false
    /// warehaus:// links that arrived before the page was ready.
    private var pendingLinks: [String] = []
    /// A newer web Portal waiting for its reload.
    private(set) var webUpdate = WebUpdateState()
    /// When the window last came to the front, and when someone last used the app.
    private var focusedAt: Date?
    private var lastInputAt = Date()
    private var inputMonitor: Any?
    private var idleTimer: Timer?
    /// The page to open first instead of home, after an update relaunch.
    private var restoreURL: URL?
    /// Carries out Update now and Restart runner. Set by the menu bar app;
    /// while nil the hello does not claim `runnerControl`.
    public weak var runnerActions: RunnerActionHandling? {
        didSet { if pageReady { sendHello() } }
    }
    /// Whether this page is a staff page, and which runner actions are running.
    private(set) var runnerGate = RunnerActionGate()

    public init(
        origins: PortalOrigins?,
        appVersion: String,
        notifier: AlertNotifying = SystemAlertNotifier(),
        seenAlerts: SeenAlertStoring = DefaultsSeenAlertStore(),
        openInBrowser: @escaping (URL) -> Void = { NSWorkspace.shared.open($0) }
    ) {
        self.origins = origins
        self.appVersion = appVersion
        self.notifier = notifier
        tracker = AlertTracker(store: seenAlerts)
        self.openInBrowser = openInBrowser
        super.init()
        NotificationCenter.default.addObserver(
            self, selector: #selector(appBecameActive), name: NSApplication.didBecomeActiveNotification, object: nil
        )
    }

    /// A Portal notification was clicked: show the window and hand its raw
    /// warehaus:// link to the page.
    public func openNotification(userInfo: [AnyHashable: Any]) {
        guard let link = AlertNotificationContent.link(fromUserInfo: userInfo) else { return }
        open(portalLink: link)
    }

    /// Shows the window and brings it to the front, building it and loading
    /// the Portal the first time. A closed window is only hidden, so it comes
    /// back with its page.
    public func show() {
        if window == nil { build() }
        if window?.isMiniaturized == true { window?.deminiaturize(nil) }
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    /// Shows the window and hands `link` (a raw warehaus:// link) to the page.
    /// Swift never reads the route; the Portal resolves it.
    public func open(portalLink link: String) {
        guard let link = PortalLink.accept(link) else {
            log.notice("Refused a link that is not warehaus://")
            return
        }
        show()
        if pageReady {
            send(.navigate(url: link))
        } else {
            pendingLinks.append(link)
        }
    }

    // MARK: - Update relaunch

    /// Before the update swap: saves whether the window is open, its frame
    /// and the Portal page it shows.
    public func saveForRelaunch() {
        let url = webView?.url.flatMap { origins?.isPortal($0) == true ? $0 : nil }
        WindowRestore.save(WindowRestore(open: window?.isVisible == true, frame: window?.frame, url: url, savedAt: Date()))
    }

    /// At launch: when an update just relaunched the app, puts the window back
    /// as it was (or leaves it closed if it was) and returns true. False on an
    /// ordinary launch.
    public func restoreAfterUpdate() -> Bool {
        guard let state = WindowRestore.take() else { return false }
        if let url = state.url, origins?.isPortal(url) == true { restoreURL = url }
        guard state.open else { return true }
        show()
        if let frame = state.frame { window?.setFrame(frame, display: true) }
        return true
    }

    // MARK: - Window

    private func build() {
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: Self.defaultSize),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Warehaus Portal"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        // A compact toolbar makes the title bar about 40px tall, so the window
        // buttons sit in the middle of the strip the Portal leaves empty.
        let toolbar = NSToolbar(identifier: "PortalWindow")
        toolbar.showsBaselineSeparator = false
        window.toolbar = toolbar
        window.toolbarStyle = .unifiedCompact
        window.contentMinSize = Self.minimumSize
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("PortalWindow")
        #if DEBUG
        applyDebugArguments(to: window)
        #endif

        let content = NSView()
        let webView = makeWebView()
        let strip = DragStripView()
        for view in [webView, strip] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: content.topAnchor),
            webView.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            strip.topAnchor.constraint(equalTo: content.topAnchor),
            strip.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            strip.heightAnchor.constraint(equalToConstant: Self.titleBarHeight),
        ])
        window.contentView = content
        self.window = window
        self.webView = webView
        refreshPermission()
        watchActivity()
        loadHome()
    }

    private func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        let proxy = BridgeProxy(owner: self)
        configuration.userContentController.add(proxy, name: NativeBridge.handlerName)
        bridge = proxy
        if origins?.flavor == .debug {
            configuration.userContentController.addUserScript(
                WKUserScript(source: ConvexGuard.userScript, injectionTime: .atDocumentStart, forMainFrameOnly: false)
            )
        }
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        #if DEBUG
        webView.isInspectable = true
        #endif
        return webView
    }

    private func loadHome() {
        guard let webView else { return }
        guard let origins else {
            showRefusal("This debug build only opens a localhost Portal. Launch it with -PortalURL http://localhost:<port>/projects.")
            return
        }
        let start = restoreURL ?? origins.home
        restoreURL = nil
        guard origins.flavor == .debug else {
            loadFresh(start)
            return
        }
        // Debug: block production Convex before the first request, or load nothing.
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: ConvexGuard.ruleListIdentifier,
            encodedContentRuleList: ConvexGuard.contentRules
        ) { [weak self] list, error in
            MainActor.assumeIsolated {
                guard let self, let webView = self.webView else { return }
                guard let list else {
                    self.log.error("Convex guard did not compile: \(error?.localizedDescription ?? "unknown", privacy: .public)")
                    self.showRefusal(ConvexGuard.refusal)
                    return
                }
                webView.configuration.userContentController.add(list)
                self.loadFresh(start)
            }
        }
    }

    private func showRefusal(_ message: String) {
        let text = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
        webView?.loadHTMLString(
            "<body style=\"font:14px -apple-system;padding:64px 32px;color-scheme:light dark\">\(text)</body>",
            baseURL: nil
        )
    }

    // MARK: - Bridge

    func send(_ message: ShellMessage) {
        webView?.evaluateJavaScript(ShellScript.dispatch(message)) { [log] _, error in
            if let error { log.error("Shell message failed: \(error.localizedDescription, privacy: .public)") }
        }
    }

    /// The runner's id changed: tell the page in a new hello.
    public func runnerIdChanged() {
        if pageReady { sendHello() }
    }

    func sendHello() {
        send(ShellScript.hello(appVersion: appVersion, permission: permission, runnerControl: runnerActions != nil, runnerId: runnerActions?.runnerId))
    }

    fileprivate func received(_ message: WKScriptMessage) {
        // Only the Portal's own main frame may talk to the shell.
        guard message.frameInfo.isMainFrame, let origins, let url = message.frameInfo.request.url, origins.isPortal(url) else {
            log.notice("Dropped a bridge message from outside the Portal")
            return
        }
        switch PageAction.from(message.body) {
        case let .openExternal(url): openInBrowser(url)
        case let .attention(count, alerts): handleAttention(count: count, alerts: alerts)
        case let .webUpdateReady(commit, activity): handleWebUpdate(commit: commit, activity: activity)
        case let .runnerAction(action): handleRunnerAction(action)
        case let .refuse(reason): log.notice("Refused a page message: \(reason, privacy: .public)")
        }
    }
}

// MARK: - Attention

extension PortalWindowController {
    /// Badge the Dock with the count, and notify alerts not seen before. The
    /// first attention after launch only seeds the seen list. Permission is
    /// asked the first time an alert would notify, never at launch.
    func handleAttention(count: Int, alerts: [AttentionAlert]) {
        // Only a staff page sends attention: it may now ask for runner actions.
        runnerGate.attentionReceived()
        notifier.setBadge(DockBadge.label(count: count))
        let fresh = tracker.receive(alerts)
        guard !fresh.isEmpty else { return }
        Task {
            if permission == .notDetermined { setPermission(await notifier.requestPermission()) }
            guard permission == .authorized else { return }
            for alert in fresh { notifier.post(AlertNotificationContent(alert)) }
        }
    }

    @objc private func appBecameActive() {
        refreshPermission()
        windowFocused()
    }

    /// Re-reads permission (it can change in System Settings) and re-sends the hello when it did.
    func refreshPermission() {
        Task { setPermission(await notifier.permission()) }
    }

    private func setPermission(_ value: NotificationPermission) {
        guard value != permission else { return }
        permission = value
        if pageReady { sendHello() }
    }
}

// MARK: - Runner actions

extension PortalWindowController {
    /// Update now or Restart runner from a staff page. The page always hears
    /// back with `runnerActionResult`, refused or not.
    func handleRunnerAction(_ action: RunnerAction) {
        if let reason = runnerGate.start(action, hasRunner: runnerActions != nil) {
            log.notice("Refused \(action.rawValue, privacy: .public): \(reason, privacy: .public)")
            send(.runnerActionResult(action: action, outcome: .refused(reason: reason)))
            return
        }
        log.info("\(action.rawValue, privacy: .public) from the Portal")
        Task { [weak self] in
            guard let self else { return }
            let outcome = await runnerActions?.perform(action) ?? .refused(reason: RunnerActionGate.noRunner)
            runnerGate.finished(action)
            send(.runnerActionResult(action: action, outcome: outcome))
        }
    }
}

// MARK: - Navigation

extension PortalWindowController: WKNavigationDelegate {
    public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let origins else {
            decisionHandler(action.request.url?.scheme == "about" ? .allow : .cancel)
            return
        }
        let isMainFrame = action.targetFrame?.isMainFrame ?? true
        switch LinkRouter.decide(url, isMainFrame: isMainFrame, origins: origins) {
        case .allow:
            decisionHandler(.allow)
        case let .openInBrowser(url):
            decisionHandler(.cancel)
            openInBrowser(url)
        case let .forwardToPortal(link):
            decisionHandler(.cancel)
            open(portalLink: link)
        case .cancel:
            decisionHandler(.cancel)
        }
    }

    public func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        pageReady = false
        runnerGate.pageChanged()
        webUpdate.pageChanged()
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url, origins?.isPortal(url) == true else { return }
        sendHello()
        pageReady = true
        let links = pendingLinks
        pendingLinks.removeAll()
        for link in links { send(.navigate(url: link)) }
        #if DEBUG
        logShellState(webView)
        snapshotIfAsked()
        injectAttentionFixtureIfAsked()
        #endif
    }


    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        log.error("Web content process ended; reloading the Portal")
        pageReady = false
        runnerGate.pageChanged()
        reloadFresh()
    }
}

// MARK: - Page UI

extension PortalWindowController: WKUIDelegate {
    /// `target="_blank"` and `window.open`: Portal pages load here, everything else in the browser.
    public func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url, let origins else { return nil }
        switch LinkRouter.decide(url, isMainFrame: true, origins: origins) {
        case .allow: webView.load(action.request)
        case let .openInBrowser(url): openInBrowser(url)
        case let .forwardToPortal(link): open(portalLink: link)
        case .cancel: break
        }
        return nil
    }

    public func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    public func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    public func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }
}

// MARK: - Window life

extension PortalWindowController: NSWindowDelegate {
    // Closing (red button or Cmd-W) only hides the window and keeps its page
    // (isReleasedWhenClosed is false). The app, the runner and the Dock icon
    // stay; only Quit in the menu stops the app.

    public func windowDidBecomeKey(_ notification: Notification) {
        windowFocused()
    }
}

// MARK: - Matching the web

extension PortalWindowController {
    /// Clears the HTTP caches (never cookies or local storage, so the sign-in
    /// stays), then loads `url` past the cache. Every load of the Portal goes
    /// through here, so the window never shows a stale build after a deploy.
    func loadFresh(_ url: URL) {
        let caches: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
        WKWebsiteDataStore.default().removeData(ofTypes: caches, modifiedSince: .distantPast) { [weak self] in
            // `() -> Void` and `_ =`: load(_:) returns WKNavigation?, and Swift 6.1
            // (Xcode 16.4, the macos-15 CI image) can't infer assumeIsolated's T here.
            MainActor.assumeIsolated { () -> Void in
                _ = self?.webView?.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
            }
        }
    }

    /// Reloads the page it is on, cache cleared first.
    func reloadFresh() {
        guard let webView, let origins else { return }
        webUpdate.reloaded()
        let current = webView.url.flatMap { origins.isPortal($0) ? $0 : nil }
        loadFresh(current ?? origins.home)
    }

    /// The page says a newer web Portal is live. Reload now if the window
    /// just came to the front or nobody has used the app for a while.
    func handleWebUpdate(commit: String, activity: PageActivity) {
        webUpdate.received(commit: commit, activity: activity)
        let now = Date()
        if let focusedAt, now.timeIntervalSince(focusedAt) <= WebReload.focusGrace, webUpdate.shouldReload(.focus) {
            reloadFresh()
        } else if webUpdate.shouldReload(.idle(seconds: now.timeIntervalSince(lastInputAt))) {
            reloadFresh()
        }
    }

    fileprivate func windowFocused() {
        let now = Date()
        focusedAt = now
        lastInputAt = now
        if webUpdate.shouldReload(.focus) { reloadFresh() }
    }

    /// Input in the app resets the idle clock; a timer reloads a waiting update once the app is idle.
    fileprivate func watchActivity() {
        guard inputMonitor == nil else { return }
        inputMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .rightMouseDown, .scrollWheel]) { [weak self] event in
            MainActor.assumeIsolated { self?.lastInputAt = Date() }
            return event
        }
        idleTimer = Timer.scheduledTimer(withTimeInterval: WebReload.idleCheckInterval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.webUpdate.isPending else { return }
                if self.webUpdate.shouldReload(.idle(seconds: Date().timeIntervalSince(self.lastInputAt))) { self.reloadFresh() }
            }
        }
    }
}

/// WKUserContentController holds its handlers strongly; this keeps the window weak.
private final class BridgeProxy: NSObject, WKScriptMessageHandler {
    weak var owner: PortalWindowController?

    init(owner: PortalWindowController) {
        self.owner = owner
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated { owner?.received(message) }
    }
}

/// The 40px strip over the top of the page: drags the window, and a double
/// click zooms or minimizes as System Settings says.
final class DragStripView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }

    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        if event.clickCount == 2 {
            switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
            case "Minimize": window.performMiniaturize(nil)
            case "None": break
            default: window.performZoom(nil)
            }
        } else {
            window.performDrag(with: event)
        }
    }
}
