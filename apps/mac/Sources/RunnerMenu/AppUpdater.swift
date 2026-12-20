import AppKit
import Combine
import CryptoKit
import Foundation
import RunnerSupervisor
import os

// Self-update between runs, never during one. AppUpdater holds the order:
// check (on launch, every 15 minutes and after wake), download, verify, hold the runner
// so it claims nothing new, wait for its runs to end, save the window, swap,
// relaunch, and roll back if the new app doesn't check in. Silent: no prompt. The work behind it is in
// three small protocols so the tests use fakes.

/// Where the latest release comes from: the runner's `app-release` command.
public protocol ReleaseSource: Sendable {
    func latest() async throws -> AppRelease?
}

/// The download and the checks on it.
@MainActor
public protocol UpdateWorkspace: AnyObject {
    /// Fetches the zip into a fresh folder in Application Support.
    func download(_ release: AppRelease) async throws -> URL
    func measure(_ zip: URL) throws -> (size: Int, sha256: String)
    /// `ditto -x -k`. Returns the .app inside.
    func unzip(_ zip: URL) async throws -> URL
    /// codesign, its team identifier, Info.plist and Gatekeeper. Size and hash are filled in by the caller.
    func inspect(_ app: URL) async -> DownloadFacts
    /// Deletes everything downloaded.
    func discard()
}

/// Replacing this app and starting the new one.
@MainActor
public protocol AppSwapping: AnyObject {
    /// False when the app can't replace itself where it is (no write access).
    func canReplace() -> Bool
    /// Moves this app aside as the rollback copy and puts `newApp` in the same
    /// folder under its own name (a renamed app lands at its new name).
    func swap(in newApp: URL) throws
    /// Starts the app now in place, telling it where to check in. Returns its process id.
    func launchReplacement(checkIn: URL) async throws -> pid_t
    func isRunning(_ pid: pid_t) -> Bool
    func checkedIn(_ flag: URL) -> Bool
    /// The new app failed: stop it, put the rollback copy back.
    func rollBack(stopping pid: pid_t) throws
    /// The new app is up: delete the rollback copy and quit this one.
    func finish()
    var checkInFlag: URL { get }
}

@MainActor
public final class AppUpdater: ObservableObject {
    @Published public private(set) var phase: UpdatePhase = .upToDate
    /// Failed checks, downloads and installs in a row. Up to date resets it.
    public private(set) var failuresInARow = 0

    public let current: AppBuild
    private let source: ReleaseSource
    private let workspace: UpdateWorkspace
    private let swapper: AppSwapping
    private let stopRunner: () -> Void
    private let startRunner: () -> Void
    private let holdRunner: () -> Void
    private let releaseRunner: () -> Void
    private let repeatHold: () -> Void
    private let saveWindow: () -> Void
    private let system: OperatingSystemVersion
    private let sleep: (TimeInterval) async -> Void
    private let now: () -> Date
    private let log = Logger(subsystem: "co.warehaus.runner.app", category: "update")

    private var readyApp: URL?
    private var snapshot = RunnerSnapshot()
    private var checking = false
    private var schedule = Set<AnyCancellable>()
    private var wakeCheck: Task<Void, Never>?
    /// When the update became ready and the hold was asked for.
    private var readySince: Date?
    /// When pause was sent again because the hold was never confirmed.
    private var holdResentAt: Date?
    private var holdWatch: Task<Void, Never>?

    static let unreachable = "couldn't reach the Portal"

    public init(
        current: AppBuild,
        source: ReleaseSource,
        workspace: UpdateWorkspace,
        swapper: AppSwapping,
        stopRunner: @escaping () -> Void,
        startRunner: @escaping () -> Void,
        holdRunner: @escaping () -> Void = {},
        releaseRunner: @escaping () -> Void = {},
        repeatHold: @escaping () -> Void = {},
        saveWindow: @escaping () -> Void = {},
        system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion,
        sleep: @escaping (TimeInterval) async -> Void = { try? await Task.sleep(for: .seconds($0)) },
        now: @escaping () -> Date = Date.init
    ) {
        self.current = current
        self.source = source
        self.workspace = workspace
        self.swapper = swapper
        self.stopRunner = stopRunner
        self.startRunner = startRunner
        self.holdRunner = holdRunner
        self.releaseRunner = releaseRunner
        self.repeatHold = repeatHold
        self.saveWindow = saveWindow
        self.system = system
        self.sleep = sleep
        self.now = now
    }

    /// "Version 1.4, up to date" or "Version 1.4, updating to 1.5".
    public var versionLine: String {
        MenuState.versionLine(phase, current: current)
    }

    // MARK: When to check

    /// Every 15 minutes (AppUpdateRule.checkInterval), on the main run loop.
    public static var liveTicks: AnyPublisher<Void, Never> {
        Timer.publish(every: AppUpdateRule.checkInterval, on: .main, in: .common).autoconnect()
            .map { _ in () }.eraseToAnyPublisher()
    }

    /// Each time the Mac wakes from sleep. Posted on the main thread.
    public static var liveWakes: AnyPublisher<Void, Never> {
        NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.didWakeNotification)
            .map { _ in () }.eraseToAnyPublisher()
    }

    /// True once `startChecking` ran.
    public var isScheduled: Bool { !schedule.isEmpty }

    /// Checks now, on every tick and after every wake. A Mac that slept
    /// through a publish updates on wake; an idle one within one tick of the
    /// publish. Both publishers deliver on the main thread. Calling it again
    /// does nothing.
    public func startChecking(ticks: AnyPublisher<Void, Never>? = nil,
                              wakes: AnyPublisher<Void, Never>? = nil) {
        guard schedule.isEmpty else { return }
        let ticks = ticks ?? Self.liveTicks
        let wakes = wakes ?? Self.liveWakes
        ticks.sink { [weak self] in MainActor.assumeIsolated { self?.checkSoon() } }.store(in: &schedule)
        wakes.sink { [weak self] in MainActor.assumeIsolated { self?.checkAfterWake() } }.store(in: &schedule)
        checkSoon()
    }

    private func checkSoon() {
        Task { await check() }
    }

    /// Waits for the network, checks, and if the Portal was out of reach
    /// tries once more a minute later. A second wake replaces the first.
    private func checkAfterWake() {
        log.info("Woke from sleep: checking for an update.")
        wakeCheck?.cancel()
        wakeCheck = Task { [weak self] in
            guard let self else { return }
            await self.sleep(AppUpdateRule.wakeDelay)
            guard !Task.isCancelled else { return }
            await self.check()
            guard !Task.isCancelled, self.phase == .failed(reason: Self.unreachable) else { return }
            await self.sleep(AppUpdateRule.wakeRetryDelay)
            guard !Task.isCancelled else { return }
            await self.check()
        }
    }

    // MARK: Check and download

    /// On launch, every 15 minutes and after wake. A failed check retries at
    /// the next one. With an update already waiting, it tries the install
    /// again, so a missed runner update can't hold it past one tick.
    public func check() async {
        guard !checking else { return }
        switch phase {
        case .ready:
            await installIfSafe()
            await repeatHoldIfStuck()
            return
        case .downloading, .installing: return
        default: break
        }
        checking = true
        defer { checking = false }
        phase = .checking
        let release: AppRelease?
        do {
            release = try await source.latest()
        } catch {
            log.error("Update check failed: \(error.localizedDescription, privacy: .public)")
            return fail(Self.unreachable)
        }
        guard let release, AppUpdateRule.needsUpdate(installed: current.build, latest: release) else {
            failuresInARow = 0
            phase = .upToDate
            return
        }
        guard AppUpdateRule.runs(on: system, minMacOS: release.minMacOS) else {
            return fail("it needs macOS \(release.minMacOS)")
        }
        guard swapper.canReplace() else {
            phase = .notWritable
            return
        }
        await download(release)
    }

    /// Update now, from the Portal's Runner status modal: check now. With an
    /// update already waiting it tries the install, and if the runner is idle
    /// and has not confirmed its hold, sends pause again at once instead of
    /// after AppUpdateRule.holdConfirmWait. The install follows at the next
    /// safe moment (InstallGate); this returns without waiting for it.
    public func updateNow() async {
        guard case .ready = phase else { return await check() }
        await installIfSafe()
        guard resendHoldIfStuck(waitedEnough: true) else { return }
        Task { [weak self] in
            await self?.sleep(AppUpdateRule.holdResendGrace)
            await self?.installIfSafe()
        }
    }

    private func download(_ release: AppRelease) async {
        phase = .downloading(version: release.version)
        do {
            let zip = try await workspace.download(release)
            let measured = try workspace.measure(zip)
            if let problem = UpdateVerifier.zipVerdict(size: measured.size, sha256: measured.sha256, release: release) {
                return reject(problem)
            }
            let app = try await workspace.unzip(zip)
            var facts = await workspace.inspect(app)
            facts.size = measured.size
            facts.sha256 = measured.sha256
            if let problem = UpdateVerifier.verdict(facts, release: release, current: current) {
                return reject(problem)
            }
            readyApp = app
            phase = .ready(version: release.version)
            readySince = now()
            holdResentAt = nil
            // Stop claiming new work; runs in progress finish first.
            holdRunner()
            watchHold()
            await installIfSafe()
        } catch {
            log.error("Update download failed: \(error.localizedDescription, privacy: .public)")
            workspace.discard()
            fail("the download didn't finish")
        }
    }

    /// A failed or unsigned download is thrown away and never installed.
    private func reject(_ problem: UpdateRejection) {
        log.error("Update rejected: \(String(describing: problem), privacy: .public)")
        workspace.discard()
        readyApp = nil
        fail(problem.reason)
    }

    /// The current version keeps running; the next check tries again.
    private func fail(_ reason: String) {
        failuresInARow += 1
        phase = .failed(reason: reason)
    }

    // MARK: Install between runs

    /// The supervisor's latest state. A verified update installs once the
    /// runner holds with no run in progress (InstallGate).
    public func runnerChanged(_ snapshot: RunnerSnapshot) {
        self.snapshot = snapshot
        Task {
            await installIfSafe()
            await repeatHoldIfStuck()
        }
    }

    /// Pause was sent again and the runner has had time to read it.
    private var holdResent: Bool {
        guard let holdResentAt else { return false }
        return now().timeIntervalSince(holdResentAt) >= AppUpdateRule.holdResendGrace
    }

    /// The runner should confirm the hold within moments. If it is still idle
    /// and unconfirmed after AppUpdateRule.holdConfirmWait, pause is sent again.
    /// A runner busy then is looked at again when it goes idle (runnerChanged).
    private func watchHold() {
        holdWatch?.cancel()
        holdWatch = Task { [weak self] in
            await self?.sleep(AppUpdateRule.holdConfirmWait)
            guard !Task.isCancelled else { return }
            await self?.repeatHoldIfStuck()
        }
    }

    /// Ready, idle and unconfirmed for too long: send pause once more, wait
    /// for the runner to read it, then install once no run is in progress
    /// (InstallGate, holdResent), whether or not the runner confirms.
    private func repeatHoldIfStuck() async {
        guard resendHoldIfStuck(waitedEnough: false) else { return }
        await sleep(AppUpdateRule.holdResendGrace)
        await installIfSafe()
    }

    /// Sends pause once more when the update is ready, the runner idle and the
    /// hold unconfirmed, and it was not sent again already. `waitedEnough`
    /// skips AppUpdateRule.holdConfirmWait (Update now). True when it sent.
    private func resendHoldIfStuck(waitedEnough: Bool) -> Bool {
        guard case .ready = phase, holdResentAt == nil, let readySince,
              waitedEnough || now().timeIntervalSince(readySince) >= AppUpdateRule.holdConfirmWait,
              snapshot.activity == .idle, !snapshot.heldForUpdate else { return false }
        log.notice("The runner hasn't confirmed the update hold. Sending pause again.")
        holdResentAt = now()
        repeatHold()
        return true
    }

    private func installIfSafe() async {
        guard case let .ready(version) = phase, let app = readyApp,
              InstallGate.safeToInstall(snapshot, holdResent: holdResent) else { return }
        phase = .installing(version: version)
        holdWatch?.cancel()
        holdWatch = nil
        readySince = nil
        holdResentAt = nil
        // The relaunched app opens the window where it was.
        saveWindow()
        stopRunner()
        do {
            try swapper.swap(in: app)
        } catch {
            log.error("Swap failed: \(error.localizedDescription, privacy: .public)")
            workspace.discard()
            readyApp = nil
            fail("the app couldn't be replaced")
            releaseRunner()
            startRunner()
            return
        }
        let pid: pid_t
        do {
            pid = try await swapper.launchReplacement(checkIn: swapper.checkInFlag)
        } catch {
            return await rollBack(pid: 0)
        }
        var waited: TimeInterval = 0
        while true {
            switch SwapOutcome.decide(checkedIn: swapper.checkedIn(swapper.checkInFlag), newAppRunning: swapper.isRunning(pid), waited: waited) {
            case .keepNew:
                readyApp = nil
                workspace.discard()
                swapper.finish()
                return
            case .rollBack:
                return await rollBack(pid: pid)
            case .keepWaiting:
                await sleep(0.5)
                waited += 0.5
            }
        }
    }

    private func rollBack(pid: pid_t) async {
        log.error("The new app didn't start. Rolling back.")
        do {
            try swapper.rollBack(stopping: pid)
        } catch {
            log.fault("Rollback failed: \(error.localizedDescription, privacy: .public)")
        }
        workspace.discard()
        readyApp = nil
        fail("the new version didn't start")
        releaseRunner()
        startRunner()
    }
}

// MARK: - The runner's app-release command

/// `node cli.mjs app-release [--production]`, so the runner secret stays with the runner.
public struct RunnerReleaseSource: ReleaseSource {
    public let policy: DeploymentPolicy
    public let locator: RunnerLocating

    public init(policy: DeploymentPolicy, locator: RunnerLocating? = nil) {
        self.policy = policy
        self.locator = locator ?? FirstFound.forPolicy(policy)
    }

    public struct Failed: Error, LocalizedError {
        public var errorDescription: String?
    }

    public func latest() async throws -> AppRelease? {
        guard let installation = locator.locate() else { throw Failed(errorDescription: "runner files missing") }
        let arguments = [installation.cli.path] + (policy.production ? ["app-release", "--production"] : ["app-release"])
        let result = await Command.run(installation.node.path, arguments, path: installation.path)
        guard result.status == 0 else { throw Failed(errorDescription: "app-release exited \(result.status)") }
        for line in result.output.split(whereSeparator: \.isNewline) {
            if let parsed = AppRelease.parse(line: String(line)) { return parsed }
        }
        throw Failed(errorDescription: "app-release printed no release line")
    }
}

#if DEBUG
/// Debug only: `-UpdateRelease <release.json>` reads the release from a file
/// (a file:// url to a local zip is fine), so the update can be tried end to
/// end without the Portal.
public struct FileReleaseSource: ReleaseSource {
    public let file: URL
    public func latest() async throws -> AppRelease? {
        try JSONDecoder().decode(AppRelease.self, from: Data(contentsOf: file))
    }
}
#endif

// MARK: - Download and checks

@MainActor
public final class LiveUpdateWorkspace: UpdateWorkspace {
    private let root: URL
    private var folder: URL?

    public init(root: URL = LiveUpdateWorkspace.defaultRoot) {
        self.root = root
    }

    public nonisolated static var defaultRoot: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("co.warehaus.runner.app/Updates", isDirectory: true)
    }

    public func download(_ release: AppRelease) async throws -> URL {
        discard()
        // Leftovers from an earlier try (the rollback copy has its own folder).
        for old in (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        where old.lastPathComponent.first?.isNumber == true {
            try? FileManager.default.removeItem(at: old)
        }
        let folder = root.appendingPathComponent("\(release.build)-\(UUID().uuidString.prefix(8))", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        self.folder = folder
        let zip = folder.appendingPathComponent("Warehaus-Portal.zip")
        if release.url.isFileURL {
            try FileManager.default.copyItem(at: release.url, to: zip)
        } else {
            guard release.url.scheme == "https" else { throw RunnerReleaseSource.Failed(errorDescription: "not https") }
            let (temporary, response) = try await URLSession.shared.download(from: release.url)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw RunnerReleaseSource.Failed(errorDescription: "download refused") }
            try FileManager.default.moveItem(at: temporary, to: zip)
        }
        return zip
    }

    public func measure(_ zip: URL) throws -> (size: Int, sha256: String) {
        let handle = try FileHandle(forReadingFrom: zip)
        defer { try? handle.close() }
        var hasher = SHA256()
        var size = 0
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
            size += chunk.count
        }
        let hex = hasher.finalize().map { String(format: "%02x", $0) }.joined()
        return (size, hex)
    }

    public func unzip(_ zip: URL) async throws -> URL {
        let out = zip.deletingLastPathComponent().appendingPathComponent("unzipped", isDirectory: true)
        let result = await Command.run("/usr/bin/ditto", ["-x", "-k", zip.path, out.path], path: ["/usr/bin", "/bin"])
        guard result.status == 0 else { throw RunnerReleaseSource.Failed(errorDescription: "ditto failed") }
        let apps = try FileManager.default.contentsOfDirectory(at: out, includingPropertiesForKeys: nil).filter { $0.pathExtension == "app" }
        guard apps.count == 1 else { throw RunnerReleaseSource.Failed(errorDescription: "expected one app in the zip") }
        return apps[0]
    }

    public func inspect(_ app: URL) async -> DownloadFacts {
        let tools = ["/usr/bin", "/bin", "/usr/sbin"]
        let verify = await Command.run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path], path: tools)
        let details = await Command.run("/usr/bin/codesign", ["-dv", app.path], path: tools)
        let team = details.output.split(whereSeparator: \.isNewline)
            .first { $0.hasPrefix("TeamIdentifier=") }
            .map { String($0.dropFirst("TeamIdentifier=".count)) }
        let gatekeeper = await Command.run("/usr/sbin/spctl", ["-a", "-t", "exec", "-vv", app.path], path: tools)
        let accepted = gatekeeper.status == 0 && gatekeeper.output.contains("source=Notarized Developer ID")
        let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist")) as? [String: Any] ?? [:]
        return DownloadFacts(
            size: 0,
            sha256: "",
            signatureValid: verify.status == 0,
            teamIdentifier: team,
            bundleIdentifier: info["CFBundleIdentifier"] as? String,
            build: (info["CFBundleVersion"] as? String).flatMap { Int($0) },
            gatekeeperAccepted: accepted
        )
    }

    public func discard() {
        if let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil
    }
}

// MARK: - Swapping the bundle

@MainActor
public final class LiveAppSwapper: AppSwapping {
    private let installed: URL
    private let rollback: URL
    /// Where the new app lives after `swap`: next to this one, under the new
    /// app's own name. Same as `installed` unless the app was renamed.
    private var replacement: URL
    public let checkInFlag: URL
    private var extraArguments: [String]
    private let log = Logger(subsystem: "co.warehaus.runner.app", category: "update")

    /// - extraArguments: passed on to the new app (debug fixtures only).
    public init(installed: URL = Bundle.main.bundleURL, root: URL = LiveUpdateWorkspace.defaultRoot, extraArguments: [String] = []) {
        self.installed = installed
        replacement = installed
        rollback = root.appendingPathComponent("rollback/\(installed.lastPathComponent)", isDirectory: true)
        checkInFlag = root.appendingPathComponent("checked-in")
        self.extraArguments = extraArguments
    }

    public func canReplace() -> Bool {
        let files = FileManager.default
        return files.isWritableFile(atPath: installed.deletingLastPathComponent().path) && files.isWritableFile(atPath: installed.path)
    }

    public func swap(in newApp: URL) throws {
        let files = FileManager.default
        try files.createDirectory(at: rollback.deletingLastPathComponent(), withIntermediateDirectories: true)
        if files.fileExists(atPath: rollback.path) { try files.removeItem(at: rollback) }
        try? files.removeItem(at: checkInFlag)
        let target = installed.deletingLastPathComponent().appendingPathComponent(newApp.lastPathComponent, isDirectory: true)
        // A renamed app never lands on top of some other copy already there.
        if target.standardizedFileURL != installed.standardizedFileURL, files.fileExists(atPath: target.path) {
            throw CocoaError(.fileWriteFileExists, userInfo: [NSFilePathErrorKey: target.path])
        }
        try files.moveItem(at: installed, to: rollback)
        do {
            try files.moveItem(at: newApp, to: target)
            replacement = target
        } catch {
            // Put this app back before reporting.
            try? files.moveItem(at: rollback, to: installed)
            throw error
        }
    }

    public func launchReplacement(checkIn: URL) async throws -> pid_t {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.createsNewApplicationInstance = true
        configuration.arguments = ["-UpdateCheckIn", checkIn.path] + extraArguments
        let app = try await NSWorkspace.shared.openApplication(at: replacement, configuration: configuration)
        return app.processIdentifier
    }

    public func isRunning(_ pid: pid_t) -> Bool {
        NSRunningApplication(processIdentifier: pid).map { !$0.isTerminated } ?? false
    }

    public func checkedIn(_ flag: URL) -> Bool {
        FileManager.default.fileExists(atPath: flag.path)
    }

    public func rollBack(stopping pid: pid_t) throws {
        if pid > 0, let app = NSRunningApplication(processIdentifier: pid) { app.forceTerminate() }
        let files = FileManager.default
        guard files.fileExists(atPath: rollback.path) else { return }
        if files.fileExists(atPath: replacement.path) { try files.removeItem(at: replacement) }
        if files.fileExists(atPath: installed.path) { try files.removeItem(at: installed) }
        try files.moveItem(at: rollback, to: installed)
        replacement = installed
    }

    public func finish() {
        try? FileManager.default.removeItem(at: rollback)
        try? FileManager.default.removeItem(at: checkInFlag)
        log.info("Updated. This copy quits.")
        NSApp.terminate(nil)
    }
}

/// The new app's side: started with `-UpdateCheckIn <path>`, it writes that
/// file once it is up, and the old copy then quits and deletes its rollback.
public enum UpdateCheckIn {
    public static func writeIfAsked(arguments: UserDefaults = .standard) {
        guard let path = arguments.string(forKey: "UpdateCheckIn") else { return }
        // Only the update folder: a stray argument can't make the app write elsewhere.
        let flag = URL(fileURLWithPath: path).standardizedFileURL
        guard flag.deletingLastPathComponent() == LiveUpdateWorkspace.defaultRoot.standardizedFileURL else { return }
        try? Data("\(ProcessInfo.processInfo.processIdentifier)\n".utf8).write(to: flag)
    }
}
