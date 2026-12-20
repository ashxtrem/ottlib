package dev.ottlib.core.presentation

import android.content.Context
import dev.ottlib.core.data.AuthTokenStore
import dev.ottlib.core.data.ConnectionManager
import dev.ottlib.core.data.DeviceIdentity
import dev.ottlib.core.data.HiddenTitleStore
import dev.ottlib.core.data.PictureModeStore
import dev.ottlib.core.data.PlaybackPreferences
import dev.ottlib.core.data.ProfileAccess
import dev.ottlib.core.data.ProfileSession
import dev.ottlib.core.data.ProfileSessionStore
import dev.ottlib.core.data.RecentSearchScope
import dev.ottlib.core.data.RecentSearchStore
import dev.ottlib.core.data.ServerAccess
import dev.ottlib.core.data.ServerStore
import dev.ottlib.core.data.TrackChoiceStore
import dev.ottlib.core.data.UpdatePreferences
import dev.ottlib.core.discovery.ServerDiscovery
import dev.ottlib.core.network.AuthTokenInterceptor
import dev.ottlib.core.network.DeviceIdInterceptor
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.ProfileSessionInterceptor
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.player.OttlibPlayerFactory
import dev.ottlib.core.presentation.sync.LibrarySync
import dev.ottlib.core.presentation.find.FindLauncher
import dev.ottlib.core.presentation.metadata.MetadataRefresh
import dev.ottlib.core.presentation.player.AutoPlayStreak
import dev.ottlib.core.presentation.player.PlaybackSequence
import dev.ottlib.core.presentation.player.PlaybackProgressPublisher
import dev.ottlib.core.presentation.update.AppUpdates
import dev.ottlib.core.presentation.update.InstalledApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * Manual dependency wiring shared by the TV and phone apps. Each app supplies what differs between form factors
 * ([continueWatching], and [InstalledApp] for self-updates).
 */
class AppContainer(context: Context, val continueWatching: ContinueWatchingPublisher, installedApp: InstalledApp) {
    /** Outlives screens: used for work that must finish after a screen closes (final progress save). */
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val deviceIdentity = DeviceIdentity(context)
    val pictureModes = PictureModeStore(context)
    val trackChoices = TrackChoiceStore(context)
    val hiddenTitles = HiddenTitleStore(context)
    val recentSearches = RecentSearchStore(context)
    val authTokens = AuthTokenStore(context)
    val profileTokens = ProfileSessionStore(context)

    private val permissionRevision = MutableStateFlow(0L)
    fun refreshMaintenance() { permissionRevision.update { it + 1 } }
    val canMaintain = MutableStateFlow(false)

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            chain.proceed(chain.request()).also { response ->
                if (response.code == 403 && response.request.url.encodedPath != "/api/maintenance/status") {
                    canMaintain.value = false
                    refreshMaintenance()
                }
            }
        }
        .addInterceptor(DeviceIdInterceptor { deviceIdentity.deviceIdBlocking() })
        .addInterceptor(AuthTokenInterceptor { authTokens.tokenBlocking(it) })
        .addInterceptor(ProfileSessionInterceptor({ profileTokens.tokenBlocking(it) }, { url, sent -> profileSession.onRequired(url, sent) }))
        .build()

    val api: OttlibApi = OttlibApi(httpClient, profileTokens::tokenBlocking) { connection.activeServer.value }
    val progressPublisher = PlaybackProgressPublisher(api, continueWatching)
    val connection = ConnectionManager(ServerStore(context), authTokens, ServerAccess(api::serverInfo, api::authStatus, api::login))

    /**
     * Which profile the active server is used as. Hosts call [ProfileSession.resolve] after connecting (ConnectViewModel
     * does) and route to the picker on [dev.ottlib.core.data.ProfileState.NeedsPick]. A profile change clears Watch Next.
     */
    val profileSession = ProfileSession(
        profileTokens,
        ProfileAccess(api::profiles, api::selectProfile, api::deselectProfile, api::profileMe),
        { connection.activeServer.value },
        { withContext(Dispatchers.IO) { progressPublisher.clear() } },
    )

    private fun playbackOwner(): dev.ottlib.core.presentation.player.PlaybackOwner? {
        val viewer = api.watchViewer() ?: return null
        val scope = RecentSearchScope.of(viewer.origin, profileSession.state.value) ?: return null
        return dev.ottlib.core.presentation.player.PlaybackOwner(viewer, "${viewer.origin.scheme}://$scope")
    }
    val playbackPreferences = PlaybackPreferences(context) { playbackOwner()?.scope }
    val recovery = dev.ottlib.core.presentation.player.PlaybackRecovery(
        api, dev.ottlib.core.data.PendingPlaybackStore(context), appScope, ::playbackOwner,
    )

    val activeViewer: Flow<WatchViewer?> = combine(connection.activeServer, profileSession.state) { _, _ -> api.watchViewer() }
        .distinctUntilChanged()

    /** Recent searches are kept per server address and profile; follows both. Null while no server is active. */
    val recentSearchScope: Flow<String?> = combine(connection.activeServer, profileSession.state) { server, profile -> RecentSearchScope.of(server, profile) }
        .distinctUntilChanged()

    init {
        appScope.launch {
            combine(connection.activeServer, profileSession.state) { _, _ -> playbackOwner() }
                .distinctUntilChanged().collectLatest { recovery.reconnect() }
        }
        appScope.launch {
            combine(activeViewer, permissionRevision) { viewer, revision -> viewer to revision }
                .collectLatest { (viewer, revision) ->
                    canMaintain.value = false
                    if (viewer != null) {
                        val allowed = try { api.maintenanceStatus(viewer).canMaintain }
                        catch (error: kotlinx.coroutines.CancellationException) { throw error }
                        catch (_: Exception) { false }
                        canMaintain.value = allowed && viewer == api.watchViewer() && revision == permissionRevision.value
                    }
                }
        }
    }

    val playbackSequence = PlaybackSequence(api)
    val autoPlayStreak = AutoPlayStreak()
    val discovery = ServerDiscovery(context)
    val playerFactory = OttlibPlayerFactory(context, httpClient)
    val librarySync = LibrarySync(appScope, api::startScan, api::scanStatus)
    val findLauncher = FindLauncher(appScope, connection.serverInfo, api::findHandoff)
    val metadataRefresh = MetadataRefresh(appScope, api::refreshMetadata, api::metadataRefreshStatus, api::metadataUpdated, { api.resolve("/") })

    /** Talks to GitHub, not the Ottlib server, so it shares the connection pool but not the device-id or auth headers. */
    private val githubClient: OkHttpClient = httpClient.newBuilder().apply { interceptors().clear() }.readTimeout(60, TimeUnit.SECONDS).build()
    val updates = AppUpdates(context, appScope, githubClient, installedApp, UpdatePreferences(context))
}
